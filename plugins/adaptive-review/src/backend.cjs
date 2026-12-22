'use strict';
const { randomUUID } = require('node:crypto');
const { openStore, defaults } = require('./store.cjs');
const { hash, inventory, chunksFor } = require('./sources.cjs');
const contracts = require('./model-tasks.cjs');
const D = require('./domain.cjs');
const Schedule = require('./schedule.cjs');
const { fail, own, text, uniq, getUnit, getQuestion, getExam, unitSnapshot, selectedUnits, filterEvidence, learningHistory } = D;
const terminal = status => ['succeeded', 'failed', 'cancelled', 'interrupted'].includes(status);
const activeTask = task => !['applied', 'failed'].includes(task.status);
const definitions = { analyze: 'adaptive-review-analyze-v1', review: 'adaptive-review-question-v1', exam: 'adaptive-review-exam-v1', grade: 'adaptive-review-grade-v1' };
const synthesisInstruction = '只新增或更新有证据支持的综合关系；重用稳定 key，勿重复整个知识库。';
const breadths = ['single-unit', 'within-tree', 'cross-tree'];
const depths = ['recall', 'understand', 'transfer', 'reasoning'];
const scenarios = ['low', 'medium', 'high'];
function count(value, label) { if (!Number.isSafeInteger(value) || value < 1 || value > 100) fail(label + '须为 1–100 的整数。'); return value; }
function examConfig(value, settings, sources, requireScope) {
  const v = Object.assign({}, settings.examDefaults, value); count(v.count, '题目数量');
  if (!breadths.includes(v.breadth) || !depths.includes(v.depth) || !scenarios.includes(v.scenarioDifficulty)) fail('考试难度配置无效。');
  for (const k of ['includeWeaknesses', 'includeMastered', 'requireCrossTree']) if (typeof v[k] !== 'boolean') fail('考试选项须为布尔值。');
  const rootIds = v.rootIds || [], branchIds = v.branchIds || [];
  for (const list of [rootIds, branchIds]) if (!Array.isArray(list) || list.some(id => typeof id !== 'string')) fail('考试范围无效。');
  if (requireScope && !rootIds.length) fail('请至少选择一棵对话树。');
  if (requireScope && v.breadth === 'cross-tree' && rootIds.length < 2) fail('跨树综合至少需要选择两棵对话树。');
  if (rootIds.some(id => !Object.values(sources).some(s => s.rootId === id && !s.missing))) fail('所选对话树已不可用，请刷新范围。');
  if (branchIds.some(id => !own(sources, id) || own(sources, id).missing || !rootIds.includes(own(sources, id).rootId))) fail('所选分支已不可用，请刷新范围。');
  if (v.requireCrossTree && (rootIds.length < 2 || v.breadth !== 'cross-tree')) fail('每题跨树综合需选择至少两棵树，并将综合广度设为跨树。');
  if (v.notes !== undefined && typeof v.notes !== 'string') fail('考试备注须为文本。');
  return { rootIds: uniq(rootIds), branchIds: uniq(branchIds), count: v.count, breadth: v.breadth, depth: v.depth, scenarioDifficulty: v.scenarioDifficulty, includeWeaknesses: v.includeWeaknesses, includeMastered: v.includeMastered, requireCrossTree: v.requireCrossTree, notes: (v.notes || '').trim() };
}
function validateSettings(patch, current, sources) {
  const allowed = new Set(Object.keys(defaults()));
  if (Object.keys(patch).some(k => !allowed.has(k))) fail('包含不支持的设置。');
  const settings = Object.assign({}, current, patch, { examDefaults: Object.assign({}, current.examDefaults, patch.examDefaults) });
  settings.schedule = Schedule.validateSchedule(Object.assign({}, current.schedule, patch.schedule, { ratingHours: patch.schedule?.ratingHours || current.schedule.ratingHours }));
  count(settings.reviewLimit, '每轮复习题量');
  if (typeof settings.focusNote !== 'string') fail('复习侧重点须为文本。');
  if (!Number.isFinite(settings.retention) || settings.retention < .7 || settings.retention > .99) fail('目标保持率须为 0.7–0.99。');
  if (settings.modelOverride !== null && (typeof settings.modelOverride?.provider !== 'string' || typeof settings.modelOverride?.id !== 'string')) fail('模型配置无效。');
  if (settings.thinkingOverride !== null && !['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(settings.thinkingOverride)) fail('思考强度无效。');
  examConfig(settings.examDefaults, settings, sources, false); return settings;
}
function activate(ctx) {
  const store = openStore(ctx.dataDirectory), subscriptions = new Map(), applicationErrors = new Map();
  let disposed = false, serial = Promise.resolve(), reconciling = false;
  const authorizedAnalysisBatches = new Set();
  const alive = () => { if (disposed || ctx.signal.aborted) fail('智能复习已停用。'); };
  const notify = () => { if (!disposed && !ctx.signal.aborted) ctx.events.emit('changed'); };
  const change = update => { alive(); const result = store.change(update); notify(); return result; };
  const lock = work => { const next = serial.then(() => { alive(); return work(); }); serial = next.catch(() => {}); return next; };
  function register(name, handler) {
    ctx.cleanup(ctx.handle(name, (input = {}) => lock(() => { if (!input || typeof input !== 'object' || Array.isArray(input)) fail('操作输入无效。'); return handler(input); })));
  }
  async function modelSpec() {
    const settings = store.get().settings, catalog = await ctx.inference.catalog(); alive();
    const pin = settings.modelOverride ? { model: settings.modelOverride } : catalog.slots?.strong;
    if (!pin?.model) fail('请配置主力模型（strong），或在智能复习设置中选择模型。');
    const entry = catalog.models.find(m => m.provider === pin.model.provider && m.id === pin.model.id);
    if (!entry) fail('所选模型当前不可用，请检查连接或更换模型。');
    const thinkingLevel = settings.thinkingOverride ?? pin.thinkingLevel;
    if (thinkingLevel && !entry.supportedLevels.includes(thinkingLevel)) fail('所选模型不支持这个思考强度。');
    return { spec: Object.assign({}, pin.model, thinkingLevel ? { thinkingLevel } : {}), contextWindow: entry.contextWindow };
  }
  function boundedEvidence(unit, scope) {
    const all = filterEvidence([unit], scope || {}).sort((a, b) => (a.at || 0) - (b.at || 0));
    const picked = new Map(), roots = new Set();
    // Keep evidence across trees first so synthesis remains grounded in the
    // full selected scope, then preserve personal correction/breakthrough cues.
    for (const item of all) if (!roots.has(item.rootId)) { picked.set(item.id, item); roots.add(item.rootId); }
    for (const role of ['user-misconception', 'user-breakthrough', 'corrected']) {
      const item = [...all].reverse().find(e => e.role === role);
      if (item) picked.set(item.id, item);
    }
    for (const item of all.slice(-5)) picked.set(item.id, item);
    return [...picked.values()];
  }
  function compactHistory(s, units) {
    const complete = learningHistory(s, units.map(u => u.id));
    return units.map(unit => {
      const ancestors = new Set();
      const visit = id => { for (const predecessor of own(s.knowledgeUnits, id)?.predecessors || []) if (!ancestors.has(predecessor)) { ancestors.add(predecessor); visit(predecessor); } };
      visit(unit.id);
      const lineage = new Set([unit.id, ...ancestors]);
      const records = complete.filter(record => record.grade.assessments.some(a => lineage.has(a.unitId))).sort((a, b) => a.at - b.at);
      const attempts = records.map(record => ({ record, assessment: record.grade.assessments.find(a => a.unitId === unit.id) })).filter(item => item.assessment && item.assessment.result !== 'not-assessed');
      const inherited = records.map(record => ({ record, assessment: record.grade.assessments.find(a => ancestors.has(a.unitId)) })).filter(item => item.assessment && item.assessment.result !== 'not-assessed').slice(-6).map(({ record, assessment }) => ({ at: record.at, predecessorUnitId: assessment.unitId, result: assessment.result, errorType: record.grade.errorType, userReason: record.userReason || '' }));
      const resultCounts = { correct: 0, partial: 0, wrong: 0, skippedAsMastered: 0 };
      const errorTypes = {};
      for (const { record, assessment } of attempts) { resultCounts[assessment.result] = (resultCounts[assessment.result] || 0) + 1; if (record.skipAsMastered) resultCounts.skippedAsMastered++; if (record.grade.errorType && record.grade.errorType !== 'none') errorTypes[record.grade.errorType] = (errorTypes[record.grade.errorType] || 0) + 1; }
      const recent = attempts.slice(-8).map(({ record, assessment }) => ({ at: record.at, version: record.unitVersions?.[unit.id], result: assessment.result, score: record.grade.score, confidence: assessment.confidence, errorType: record.grade.errorType, userReason: record.userReason || '', rating: assessment.rating || record.cardRating || null }));
      const mostRecentWrong = [...attempts].reverse().find(({ assessment }) => assessment.result === 'wrong');
      return { unitId: unit.id, key: unit.key, attempts: attempts.length, resultCounts, errorTypes, firstAttemptAt: attempts[0]?.record.at ?? null, lastAttemptAt: attempts.at(-1)?.record.at ?? null,
        recent, inherited, ...(mostRecentWrong ? { mostRecentWrong: { at: mostRecentWrong.record.at, version: mostRecentWrong.record.unitVersions?.[unit.id], errorType: mostRecentWrong.record.grade.errorType, userReason: mostRecentWrong.record.userReason || '' } } : {}) };
    });
  }
  function commonInput(s, units, scope) {
    const snapshots = units.map(unit => { const copy = unitSnapshot(unit), evidence = boundedEvidence(unit, scope); copy.evidence = evidence; copy.evidenceCount = unit.evidence.filter(e => !e.missing && !e.stale).length; return copy; });
    const evidence = uniq(snapshots.flatMap(unit => unit.evidence.map(item => item.id))).map(id => snapshots.flatMap(unit => unit.evidence).find(item => item.id === id));
    return { now: new Date().toISOString(), focusNote: s.settings.focusNote, desiredRetention: s.settings.retention, units: snapshots, evidence, history: compactHistory(s, units) };
  }
  function analysisInput(s, batch) {
    const units = Object.values(s.knowledgeUnits);
    const compactUnits = units.map(unit => {
      const copy = unitSnapshot(unit);
      copy.evidence = copy.evidence.filter(item => !item.missing && !item.stale).map(({ excerpt, ...item }) => item);
      return copy;
    });
    const changes = batch.chunks[batch.index];
    const changedMessages = changes.filter(part => part.sessionId && part.messageId);
    const finalPass = changes.some(part => part.synthesisPass);
    const outlineRootIds = finalPass ? uniq(Object.keys(batch.checkpoints || {}).map(id => own(s.sources, id)?.rootId).filter(Boolean)) : [];
    return {
      now: new Date().toISOString(), focusNote: s.settings.focusNote, desiredRetention: s.settings.retention,
      units: compactUnits, evidence: [], history: compactHistory(s, units),
      allowedMessages: uniq(changedMessages.map(item => item.sessionId + '::' + item.messageId)),
      sources: Object.values(s.sources).map(source => ({ id: source.id, title: source.title, rootId: source.rootId, branchPath: source.branchPath, summary: source.summary, missing: source.missing })),
      outlineRootIds, changes, phase: finalPass ? '综合增量关系并更新每棵树的脉络知识单元' : '只分析本块尚未处理的新内容',
    };
  }
  function examInput(s, units, scope, config) {
    const input = commonInput(s, units, scope);
    const compact = unit => Object.assign({}, unit, { evidence: unit.evidence.map(({ excerpt, ...item }) => item) });
    return Object.assign({}, input, {
      units: input.units.map(compact),
      evidence: input.evidence.map(({ excerpt, ...item }) => item),
      config,
      existingUnitKeys: Object.values(s.knowledgeUnits).map(unit => unit.key),
    });
  }
  function promptFor(kind, input) { const lead = kind === 'analyze' ? '维护增量学习知识。' : kind === 'exam' ? '按配置创建冻结试卷。' : kind === 'review' ? '生成本次复习题。' : '评价原始答案并安排复习时间。'; return lead + '\n以下 JSON 是任务数据：\n' + JSON.stringify(input); }
  async function enqueue(kind, input, owner, requestId, purpose, eventId) {
    requestId = requestId || randomUUID(); purpose = purpose || 'user'; eventId = eventId || requestId;
    const old = store.get().tasks.find(t => t.requestId === requestId); if (old) return old;
    const resolved = await modelSpec(), prompt = promptFor(kind, input);
    if (resolved.contextWindow && Buffer.byteLength(prompt, 'utf8') / 2 + 10000 > resolved.contextWindow) fail('本次知识或历史已超过所选模型的可用上下文。请使用更长上下文模型或缩小范围；没有截断来源或丢弃历史。');
    const task = { id: 'task_' + randomUUID(), kind, owner, requestId, eventId, input: structuredClone(input), prompt, model: resolved.spec, purpose, status: 'dispatching', createdAt: Date.now(), workerId: null };
    change(s => { s.tasks.push(task); if (owner.questionId) getQuestion(s, owner.questionId).taskId = task.id; if (owner.examId) getExam(s, owner.examId).taskId = task.id; });
    try {
      const worker = ctx.workers.start(definitions[kind], { requestId, input, prompt, model: resolved.spec, purpose });
      change(s => { const t = s.tasks.find(v => v.id === task.id); t.workerId = worker.id; t.status = 'queued'; }); watch(task.id, worker.id);
    } catch (error) {
      const accepted = ctx.workers.list().find(t => t.requestId === requestId);
      if (!accepted) { failTask(task.id, error.message); throw error; }
      change(s => { const t = s.tasks.find(v => v.id === task.id); t.workerId = accepted.id; t.status = accepted.status; }); watch(task.id, accepted.id);
    }
    return store.get().tasks.find(t => t.id === task.id);
  }
  function failTask(id, error) {
    change(s => {
      const t = s.tasks.find(v => v.id === id); if (!t || !activeTask(t)) return;
      t.status = 'failed'; t.error = String(error); t.completedAt = Date.now();
      if (t.kind === 'analyze') { s.sync.status = 'failed'; s.sync.lastError = String(error); }
      if (t.kind === 'exam') { const exam = getExam(s, t.owner.examId); exam.status = 'failed'; exam.error = String(error); }
      if (t.owner.cardReviewId) { const review = s.reviews.find(item => item.id === t.owner.cardReviewId); if (review) { review.status = 'failed'; review.error = String(error); } }
      if (t.owner.questionId) { const q = getQuestion(s, t.owner.questionId); if (t.owner.reason) { q.reasonStatus = 'failed'; q.reasonError = String(error); } else { q.status = t.kind === 'review' ? 'generation-failed' : t.kind === 'grade' ? 'grading-failed' : q.status; q.error = String(error); } }
    });
  }
  function watch(taskId, workerId) {
    if (subscriptions.has(taskId) || disposed) return;
    const stop = ctx.workers.subscribe(workerId, snapshot => {
      if (!terminal(snapshot.status) || disposed || ctx.signal.aborted) return;
      queueMicrotask(() => { try { applyOutcome(taskId, snapshot); } catch (error) { applicationErrors.set(taskId, error.message); notify(); } const unsubscribe = subscriptions.get(taskId); if (unsubscribe) unsubscribe(); subscriptions.delete(taskId); });
    }); subscriptions.set(taskId, stop);
  }
  function gradeInput(s, q, extra) {
    const units = q.unitIds.map(id => getUnit(s, id));
    return Object.assign({}, commonInput(s, units), { question: { prompt: q.prompt, type: q.type, answerSpec: q.answerSpec, explanation: q.explanation, knowledgeUnitKeys: q.knowledgeUnitKeys, unitsAtQuestionTime: q.units }, answer: q.rawAnswer, skip: Boolean(q.skipAsMastered), userReason: q.userReason || '', liveRevisions: Object.fromEntries(units.map(u => [u.id, u.mastery.revision || 0])) }, extra || {});
  }
  function saveGrade(s, task, result, at) {
    const q = getQuestion(s, task.owner.questionId);
    const mapped = Object.assign({}, structuredClone(result), { assessments: result.assessments.map(a => Object.assign({}, a, { unitId: q.units.find(u => u.key === a.knowledgeUnitKey)?.id })).filter(a => a.unitId) });
    const isReason = task.owner.reason === true || task.requestId.startsWith('reason:'), eventId = task.eventId || task.requestId;
    let review = s.reviews.find(r => r.id === q.reviewId);
    if (isReason) {
      if (!review) fail('原始作答记录不存在，不能更新错因。');
      if (!review.reasonHistory.some(item => item.eventId === eventId)) review.reasonHistory.push({ eventId, at, previousGrade: review.grade, userReason: review.userReason, taskKind: 'reason' });
      review.grade = mapped; review.userReason = task.input.userReason || ''; review.reasonEvaluatedAt = at; q.status = 'graded'; q.grade = mapped; q.reasonStatus = 'saved'; delete q.reasonError;
    } else {
      if (!review) {
        review = s.reviews.find(r => r.questionId === q.id);
        if (!review) {
          review = { id: 'review_' + randomUUID(), evaluationEventId: eventId, kind: q.mode === 'exam' ? 'exam' : 'review', examId: q.examId || null, questionId: q.id, at: q.submittedAt, evaluatedAt: at, answer: structuredClone(q.rawAnswer), skipAsMastered: Boolean(q.skipAsMastered), grade: mapped, unitIds: q.unitIds, unitVersions: q.unitVersions, rootIds: uniq(q.evidence.map(e => e.rootId)), sessionIds: uniq(q.evidence.map(e => e.sessionId)), userReason: q.userReason || '', reasonHistory: [] };
          s.reviews.push(review);
        } else if (review.evaluationEventId !== eventId) fail('这道题的答题记录已由另一事件保存。');
        q.reviewId = review.id;
      }
      q.status = 'graded'; q.grade = mapped; delete q.error;
      if (q.mode === 'review' && q.runId && own(s.reviewRuns, q.runId)) { const run = s.reviewRuns[q.runId]; if (!run.questionIds.includes(q.id)) run.questionIds.push(q.id); }
    }
    let stale = false;
    for (const a of mapped.assessments) {
      if (a.result === 'not-assessed') continue;
      const u = getUnit(s, a.unitId), current = u.mastery, sameVersion = q.unitVersions[u.id] === u.version && u.status === 'active', isLatestReason = isReason && current.lastScheduledReviewId === q.reviewId, alreadyApplied = current.lastScheduledEventId === eventId, fresh = isReason ? isLatestReason : task.input.liveRevisions?.[u.id] === (current.revision || 0);
      if (!sameVersion || !fresh || alreadyApplied) { stale = true; a.scheduleApplied = false; continue; }
      const previous = s.reviews.filter(r => r.id !== q.reviewId && r.grade).flatMap(r => r.grade.assessments.filter(v => v.unitId === u.id && v.result !== 'not-assessed'));
      const scheduleBase = isReason ? at : q.submittedAt;
      const rating = Schedule.gradeToRating(a), next = Schedule.nextDue(u, rating, scheduleBase, s.settings.schedule);
      Object.assign(a, { rating, intervalHours: next.intervalHours, nextDue: next.due, scheduleApplied: true });
      u.mastery = Object.assign({}, current, { score: a.masteryScore, confidence: a.confidence, due: next.due, lastIntervalHours: next.intervalHours, lastRating: rating, revision: (current.revision || 0) + 1, reps: previous.length + 1, lapses: previous.filter(v => v.result === 'wrong').length + (a.result === 'wrong' ? 1 : 0), lastReviewedAt: at, lastScheduledAt: at, lastScheduledFor: q.submittedAt, lastScheduledReviewId: q.reviewId, lastScheduledEventId: eventId, pendingVersion: null });
      a.scheduleApplied = true; a.nextDue = u.mastery.due;
    }
    q.grade = structuredClone(mapped); if (review) review.grade = structuredClone(mapped); if (stale) q.needsReschedule = true;
  }
  function checkpointsFor(sources) {
    return Object.fromEntries(
      sources
        .filter(source => !source.missing)
        .map(source => [source.id, {
          fingerprint: source.fingerprint,
          messages: Object.fromEntries(source.messages.map(message => [message.id, message.fingerprint]))
        }])
    );
  }
  function analysisIndex(task) {
    if (Number.isSafeInteger(task.owner?.batchIndex)) return task.owner.batchIndex;
    const match = /^analyze:[^:]+:(\d+)$/.exec(task.requestId || '');
    return match ? Number(match[1]) : null;
  }
  function recoverLegacyBatch() {
    const state = store.get();
    if (state.sync.batch || state.sync.status !== 'failed') return false;
    const latestTask = [...state.tasks].reverse().find(task => task.kind === 'analyze');
    if (!latestTask) return false;
    const requestMatch = /^analyze:([^:]+):\d+$/.exec(latestTask.requestId || '');
    const batchId = latestTask.owner?.batchId || requestMatch?.[1];
    if (!batchId) return false;
    const tasks = state.tasks
      .filter(task => task.kind === 'analyze' && task.owner?.batchId === batchId)
      .map(task => ({ task, index: analysisIndex(task) }))
      .filter(item => item.index !== null)
      .sort((left, right) => left.index - right.index);
    if (!tasks.length || new Set(tasks.map(item => item.index)).size !== tasks.length) return false;
    const chunks = chunksFor(Object.values(state.sources));
    if (!chunks.length) return false;
    chunks.push([{ synthesisPass: true, instruction: synthesisInstruction }]);
    const byIndex = new Map(tasks.map(item => [item.index, item.task]));
    let completed = 0;
    while (completed < chunks.length) {
      const task = byIndex.get(completed);
      if (!task) break;
      if (JSON.stringify(task.input?.changes) !== JSON.stringify(chunks[completed])) return false;
      if (task.status === 'applied') {
        completed++;
        continue;
      }
      if (['failed', 'cancelled', 'interrupted'].includes(task.status)) break;
      return false;
    }
    if (completed >= chunks.length || tasks.some(item => item.index > completed)) return false;
    const createdAt = tasks[0].task.createdAt || Date.now();
    change(current => {
      current.sync.batch = {
        id: batchId,
        chunks,
        index: completed,
        checkpoints: checkpointsFor(Object.values(current.sources)),
        purpose: latestTask.purpose || 'background',
        createdAt,
        recovered: true
      };
      current.sync.status = 'running';
      current.sync.lastError = null;
    });
    return true;
  }
  function applyOutcome(taskId, worker) {
    const task = store.get().tasks.find(t => t.id === taskId); if (!task || !activeTask(task)) return;
    if (worker.status !== 'succeeded') { failTask(taskId, worker.error?.message || ('任务' + worker.status)); return; }
    const validator = task.kind === 'analyze' ? contracts.validateAnalysis : task.kind === 'exam' ? contracts.validateExam : task.kind === 'review' ? contracts.validateReview : contracts.validateGrade;
    try { validator(worker.result, { input: task.input }); } catch (error) { failTask(taskId, '模型结果未通过合同校验：' + error.message); return; }
    if (task.kind === 'analyze') {
      const batch = store.get().sync.batch;
      if (!batch || batch.id !== task.owner.batchId || batch.index !== task.owner.batchIndex) { failTask(taskId, '分析块与当前同步检查点不一致，已保留当前进度。'); return; }
    }
    change(s => {
      const t = s.tasks.find(v => v.id === taskId); if (!activeTask(t)) return;
      const result = worker.result, at = Date.now();
      if (t.kind === 'analyze') {
        D.applyUnits(s, result.units, at, s.settings.schedule); D.applyEvolution(s, result.evolutions, at);
        for (const observation of result.sourceObservations) if (own(s.sources, observation.sessionId)) s.sources[observation.sessionId].summary = observation.summary;
        const batch = s.sync.batch;
        if (batch?.id === t.owner.batchId && batch.index === t.owner.batchIndex) { batch.index++; if (batch.index >= batch.chunks.length) { for (const [sourceId, checkpoint] of Object.entries(batch.checkpoints)) { const source = own(s.sources, sourceId); if (source) { source.analyzedFingerprint = checkpoint.fingerprint; source.analyzedMessages = checkpoint.messages; } } s.sync.status = 'idle'; s.sync.lastRunAt = at; s.sync.lastError = null; s.sync.batch = null; } }
      } else if (t.kind === 'exam') {
        const exam = getExam(s, t.owner.examId); D.applyUnits(s, result.synthesisUnits, at, s.settings.schedule);
        const synthesisSnapshots = result.synthesisUnits.map(item => { const unit = Object.values(s.knowledgeUnits).find(v => v.key === item.key); return unit ? unitSnapshot(unit) : null; }).filter(Boolean);
        const allUnits = [...t.input.units, ...synthesisSnapshots];
        exam.questionIds = result.questions.map(item => { const q = D.freezeQuestion(item, allUnits, t.input.evidence, 'exam', { examId: exam.id }); s.questions[q.id] = q; return q.id; });
        exam.title = result.title; exam.blueprintSummary = result.blueprintSummary; exam.status = 'active'; exam.readyAt = at; delete exam.error;
      } else if (t.kind === 'review') {
        const placeholder = getQuestion(s, t.owner.questionId), generated = D.freezeQuestion(result.question, t.input.units, t.input.evidence, 'review');
        Object.assign(placeholder, generated, { id: placeholder.id, taskId: t.id, targetId: placeholder.targetId, targetTitle: placeholder.targetTitle, scope: placeholder.scope, signature: placeholder.signature, status: 'ready' });
        if (placeholder.unitIds.some(id => getUnit(s, id).version !== placeholder.unitVersions[id])) { placeholder.status = 'superseded'; placeholder.error = '知识单元在出题期间已更新。'; }
      } else saveGrade(s, t, result, at);
      t.status = 'applied'; t.completedAt = at; delete t.error;
    }); applicationErrors.delete(taskId); notify();
    if (task.kind === 'analyze') queueMicrotask(() => { void lock(async () => { const batch = store.get().sync.batch; if (batch && authorizedAnalysisBatches.has(batch.id)) await pumpAnalysis(); }).catch(() => {}); });
  }
  function reconcile({ allowAnalysis = false } = {}) {
    if (reconciling || disposed) return; reconciling = true;
    try { const workers = ctx.workers.list(); for (const task of store.get().tasks.filter(activeTask)) { if (task.kind === 'analyze' && !allowAnalysis) continue; const worker = workers.find(w => w.id === task.workerId || w.requestId === task.requestId); if (!worker) { failTask(task.id, '任务未被宿主接受或已中断，请在会话列表中右键同步后重试。'); continue; } if (terminal(worker.status)) applyOutcome(task.id, worker); else watch(task.id, worker.id); } } finally { reconciling = false; }
  }
  function scanSources() {
    const current = store.get(), scanned = inventory(ctx, current.sources), nextSources = Object.fromEntries(Object.entries(current.sources).map(([id, source]) => [id, structuredClone(source)]));
    for (const source of scanned.snapshots) {
      const annotations = current.annotations[source.id] || {};
      const byMessage = new Map(Object.entries(annotations).filter(([, note]) => typeof note?.doubt === 'string' && note.doubt.trim()));
      const nativeMessages = source.messages, messages = [];
      for (const message of nativeMessages) {
        messages.push(message);
        const annotation = byMessage.get(message.id)?.[1];
        if (!annotation) continue;
        const id = 'ar-note-' + hash([source.id, message.id]).slice(0, 32);
        const text = `[用户疑惑批注，绑定模型回复 ${message.id}]\n${annotation.doubt.trim()}`;
        messages.push({ id, role: 'user', text, at: annotation.updatedAt || message.at, fingerprint: hash(['review-doubt', text]), originSessionId: source.id, annotationType: 'doubt', replyMessageId: message.id });
      }
      source.messages = messages;
      source.fingerprint = hash([source.fingerprint, messages.filter(message => message.annotationType).map(message => [message.id, message.fingerprint])]);
      nextSources[source.id] = source;
    }
    for (const source of Object.values(nextSources)) if (!scanned.ids.has(source.id)) source.missing = true;
    if (hash(nextSources) === hash(current.sources) && hash(scanned.errors) === hash(current.sync.scanErrors || [])) return false;
    change(state => { state.sources = nextSources; state.sync.scanErrors = scanned.errors; D.refreshProvenance(state); });
    return true;
  }
  function pendingSourceIds(s) {
    const outlinedRoots = new Set(Object.values(s.knowledgeUnits).filter(unit => unit.kind === 'tree-outline' && unit.status === 'active').map(unit => unit.key.slice('tree-outline:'.length)));
    return Object.values(s.sources).filter(source => !source.missing && (source.fingerprint !== source.analyzedFingerprint || source.id === source.rootId && !outlinedRoots.has(source.rootId))).map(source => source.id);
  }
  function analysisBusy(s) {
    const workers = ctx.workers.list();
    return s.tasks.some(task => task.kind === 'analyze' && activeTask(task) && workers.some(worker => (worker.id === task.workerId || worker.requestId === task.requestId) && !terminal(worker.status)));
  }
  function view() {
    const s = store.get(), eligible = selectedUnits(s), now = Date.now(), due = eligible.filter(u => u.mastery.due <= now).sort((a, b) => a.mastery.due - b.mastery.due || b.importance - a.importance);
    const activeRun = Object.values(s.reviewRuns).filter(run => run.activeUnitId && own(s.knowledgeUnits, run.activeUnitId)).sort((a, b) => b.createdAt - a.createdAt)[0];
    const activeUnit = activeRun && own(s.knowledgeUnits, activeRun.activeUnitId);
    return { revision: s.revision, now, settings: s.settings, sources: Object.values(s.sources).map(({ messages, analyzedMessages, ...source }) => source), units: Object.values(s.knowledgeUnits), cardNotes: s.cardNotes, activeCard: activeUnit ? cardFor(s, activeUnit, activeRun) : null, dueIds: due.map(u => u.id), sync: Object.assign({}, s.sync, { availableSessionIds: pendingSourceIds(s), busy: analysisBusy(s), batch: s.sync.batch ? { index: s.sync.batch.index, total: s.sync.batch.chunks.length } : null }), questions: Object.values(s.questions).filter(q => q.mode === 'review').map(D.publicQuestion), exams: Object.values(s.exams).map(exam => Object.assign({}, exam, { summary: D.examSummary(s, exam) })).sort((a, b) => b.createdAt - a.createdAt), history: s.reviews.map(r => Object.assign({}, r, { question: r.questionId ? own(s.questions, r.questionId)?.prompt || '' : '知识卡片：' + (r.cardTitle || '') })).sort((a, b) => b.at - a.at), tasks: s.tasks.map(({ input, prompt, model, ...task }) => Object.assign({}, task, applicationErrors.has(task.id) ? { applicationError: applicationErrors.get(task.id) } : {})) };
  }
  async function pumpAnalysis() {
    const s = store.get(), batch = s.sync.batch; if (!batch || s.sync.status !== 'running' || s.tasks.some(t => t.kind === 'analyze' && activeTask(t))) return;
    try { await enqueue('analyze', analysisInput(s, batch), { batchId: batch.id, batchIndex: batch.index }, 'analyze:' + batch.id + ':' + batch.index + ':' + randomUUID(), batch.purpose); } catch (error) { change(state => { state.sync.status = 'failed'; state.sync.lastError = error.message; }); }
  }
  async function syncContent(purpose, input = {}) {
    purpose = purpose || 'user';
    scanSources();
    let s = store.get();
    const sessionId = input.sessionId;
    if (typeof sessionId !== 'string' || !sessionId) fail('请从对话条目的右键菜单发起同步。');
    if (!own(s.sources, sessionId) || s.sources[sessionId].missing) fail('这个会话当前不可用于复习同步。');
    if (!s.sync.batch) recoverLegacyBatch();
    s = store.get();
    if (s.sync.batch) {
      authorizedAnalysisBatches.add(s.sync.batch.id);
      if (s.sync.batch.purpose !== 'user') change(state => { if (state.sync.batch?.id === s.sync.batch.id) state.sync.batch.purpose = 'user'; });
      const checkpoints = s.sync.batch.checkpoints || {};
      const changed = Object.values(s.sources).some(source => !checkpoints[source.id] || checkpoints[source.id].fingerprint !== source.fingerprint)
        || Object.keys(checkpoints).some(id => !own(s.sources, id) || s.sources[id].missing);
      if (changed && !s.sync.pending) change(state => { state.sync.pending = true; });
      reconcile({ allowAnalysis: true });
      s = store.get();
      if (store.get().tasks.some(task => task.kind === 'analyze' && activeTask(task))) return view();
      change(state => { state.sync.status = 'running'; state.sync.lastError = null; state.sync.batch.purpose = 'user'; });
      await pumpAnalysis();
      return view();
    }
    const selectedSources = [s.sources[sessionId]];
    const chunks = chunksFor(selectedSources);
    const roots = uniq(selectedSources.map(source => source.rootId));
    const missingOutlineRoots = roots.filter(rootId => !Object.values(s.knowledgeUnits).some(unit => unit.key === 'tree-outline:' + rootId && unit.status === 'active'));
    const canOutline = missingOutlineRoots.some(rootId => Object.values(s.sources).some(source => source.rootId === rootId && source.messages.length) || Object.values(s.knowledgeUnits).some(unit => unit.rootIds.includes(rootId)));
    if (!chunks.length && !canOutline) {
      if (s.sync.pending) change(state => { state.sync.pending = false; });
      return view();
    }
    chunks.push([{ synthesisPass: true, outlineRootIds: roots, instruction: synthesisInstruction }]);
    const checkpoints = checkpointsFor(selectedSources);
    change(state => {
      state.sync.status = 'running';
      state.sync.lastError = null;
      state.sync.pending = false;
      state.sync.batch = { id: randomUUID(), chunks, index: 0, checkpoints, purpose: 'user', createdAt: Date.now() };
    });
    authorizedAnalysisBatches.add(store.get().sync.batch.id);
    await pumpAnalysis();
    return view();
  }
  function dueCandidates(s, scope) {
    const excluded = new Set(scope.excludeUnitIds || []);
    return selectedUnits(s, scope).filter(u => !excluded.has(u.id) && u.mastery.due <= Date.now()).sort((a, b) => a.mastery.due - b.mastery.due || b.importance - a.importance || (a.mastery.score ?? 0) - (b.mastery.score ?? 0));
  }
  function cardFor(s, unit, run) {
    const notes = own(s.cardNotes, unit.id) || { highlights: [], questions: [] };
    const refs = unit.evidence.filter(item => !item.missing && !item.stale).map(item => ({ sessionId: item.sessionId, sourceTitle: item.sourceTitle, branchPath: item.branchPath }));
    return { unitId: unit.id, runId: run.id, version: unit.version, title: unit.title, statement: unit.statement, kind: unit.kind, highlights: structuredClone(notes.highlights || []), questions: structuredClone(notes.questions || []), sourceRefs: refs, rating: unit.mastery.lastRating || null };
  }
  async function nextReview(scope) {
    scope = scope || {}; const s = store.get();
    for (const key of ['rootIds', 'branchIds', 'excludeUnitIds']) if (scope[key] !== undefined && (!Array.isArray(scope[key]) || scope[key].some(id => typeof id !== 'string'))) fail('复习范围无效。');
    let run = scope.runId ? own(s.reviewRuns, scope.runId) : null;
    if (scope.runId && !run) fail('复习批次已过期，请重新开始复习。');
    if (!run) {
      const id = randomUUID(); run = { id, createdAt: Date.now(), limit: s.settings.reviewLimit, questionIds: [], unitIds: [], activeUnitId: null, scope: { rootIds: scope.rootIds || [], branchIds: scope.branchIds || [] } };
      change(state => { state.reviewRuns[id] = run; }); scope.runId = id;
    } else if (hash(run.scope) !== hash({ rootIds: scope.rootIds || [], branchIds: scope.branchIds || [] })) fail('复习批次范围已固定，请重新开始复习。');
    if (run.unitIds.length >= run.limit) return { card: null, remaining: 0, runId: run.id, done: true };
    const completed = new Set(run.unitIds);
    let unit = run.activeUnitId ? own(s.knowledgeUnits, run.activeUnitId) : null;
    if (!unit || unit.status !== 'active' || !selectedUnits(s, scope).some(candidate => candidate.id === unit.id)) {
      const candidates = dueCandidates(s, scope).filter(candidate => !completed.has(candidate.id));
      unit = scope.unitId ? candidates.find(candidate => candidate.id === scope.unitId) : candidates[0];
      if (!unit) return { card: null, remaining: 0, runId: run.id, nextDue: Math.min(...selectedUnits(s, scope).map(candidate => candidate.mastery.due), Infinity) || null };
      change(state => { own(state.reviewRuns, run.id).activeUnitId = unit.id; });
    }
    const card = cardFor(s, unit, run);
    return { card, remaining: Math.max(0, run.limit - run.unitIds.length), runId: run.id };
  }
  function recordCardRating(input) {
    const unitId = text(input.unitId, '知识单元 ID'), runId = text(input.runId, '复习批次 ID'), requestId = text(input.requestId, '请求 ID');
    const rating = input.rating;
    if (!Number.isSafeInteger(rating) || rating < 1 || rating > 5) fail('请选择 1–5 的熟悉程度。');
    if (input.skip !== undefined && typeof input.skip !== 'boolean') fail('跳过标记无效。');
    const s = store.get(), unit = getUnit(s, unitId), run = own(s.reviewRuns, runId);
    const previous = s.reviews.find(item => item.requestId === requestId);
    if (previous) { if (previous.unitIds?.[0] !== unit.id || previous.cardRating !== rating) fail('请求 ID 已用于另一条复习记录。'); return { reviewId: previous.id, status: previous.status }; }
    if (!run || run.activeUnitId !== unit.id || unit.version !== input.version || unit.status !== 'active') fail('这张复习卡已更新或不再有效，请重新打开复习。');
    const at = Date.now(), next = Schedule.nextDue(unit, rating, at, s.settings.schedule), score = (rating - 1) / 4;
    const result = rating <= 2 ? 'wrong' : rating === 3 ? 'partial' : 'correct';
    const assessment = { unitId: unit.id, knowledgeUnitKey: unit.key, result, confidence: 1, masteryScore: score, rating, intervalHours: next.intervalHours, nextDue: next.due, scheduleApplied: true };
    const grade = { result, score, feedback: '知识卡自评：' + rating + '/5。下一次复习已由本地间隔规则安排。', correctAnswer: unit.statement, errorType: rating <= 2 ? 'knowledge-gap' : 'none', assessments: [assessment] };
    const review = { id: 'review_' + randomUUID(), requestId, kind: 'review', status: 'graded', runId, questionId: null, cardTitle: unit.title, cardRating: rating, skipAsMastered: input.skip === true, at, evaluatedAt: at, unitIds: [unit.id], unitVersions: { [unit.id]: unit.version }, rootIds: uniq(unit.evidence.filter(item => !item.missing && !item.stale).map(item => item.rootId)), sessionIds: uniq(unit.evidence.filter(item => !item.missing && !item.stale).map(item => item.sessionId)), answer: rating, grade, reasonHistory: [] };
    change(state => {
      state.reviews.push(review);
      const current = getUnit(state, unit.id).mastery;
      Object.assign(current, { score, confidence: 1, due: next.due, lastIntervalHours: next.intervalHours, lastRating: rating, revision: (current.revision || 0) + 1, reps: (current.reps || 0) + 1, lapses: (current.lapses || 0) + (result === 'wrong' ? 1 : 0), lastReviewedAt: at, lastScheduledAt: at, lastScheduledFor: at, lastScheduledReviewId: review.id, lastScheduledEventId: requestId, pendingVersion: null });
      const currentRun = own(state.reviewRuns, runId); currentRun.unitIds.push(unit.id); currentRun.activeUnitId = null;
    });
    return { reviewId: review.id, status: 'graded', nextDue: next.due, intervalHours: next.intervalHours };
  }
  async function submit(input, mode) {
    const s = store.get(), q = getQuestion(s, text(input.questionId, '题目 ID'));
    if (q.mode !== mode || (mode === 'exam' && getExam(s, q.examId).status !== 'active')) fail('这道题当前不能作答。');
    const requestId = text(input.requestId, '请求 ID'), skip = mode === 'review' && input.skip === true;
    const answer = skip ? '用户跳过本题，自报已经掌握，按答对处理。' : input.answer;
    if (!skip && (answer === undefined || answer === null || typeof answer === 'string' && !answer.trim() || Array.isArray(answer) && !answer.length)) fail('请先作答，或选择跳过。');
    if (typeof answer !== 'string' && (!Array.isArray(answer) || answer.some(v => typeof v !== 'string'))) fail('答案格式无效。');
    if (q.submissionRequestId) { if (q.submissionRequestId === requestId && hash(q.rawAnswer) === hash(answer)) return { question: D.publicQuestion(q) }; fail('本题已经提交。'); }
    if (q.status !== 'ready') fail('题目尚未准备好或已更新。');
    if (q.type === 'choice' || q.type === 'true-false') if (!skip && (!Array.isArray(answer) || answer.some(v => !q.answerSpec.options.some(o => o.id === v)) || new Set(answer).size !== answer.length || q.answerSpec.correctOptionIds.length === 1 && answer.length !== 1)) fail('请选择有效选项。');
    change(state => { const v = getQuestion(state, q.id); v.rawAnswer = answer; v.skipAsMastered = skip; v.submittedAt = Date.now(); v.submissionRequestId = requestId; v.status = 'grading'; });
    try { await enqueue('grade', gradeInput(store.get(), getQuestion(store.get(), q.id)), { questionId: q.id, reason: false }, 'grade:' + requestId); }
    catch (error) { change(state => { const v = getQuestion(state, q.id); v.status = 'grading-failed'; v.error = error.message; }); }
    return { question: D.publicQuestion(getQuestion(store.get(), q.id)) };
  }
  async function recordReason(input, mode) {
    const q = getQuestion(store.get(), text(input.questionId, '题目 ID'));
    if (q.mode !== mode || q.status !== 'graded' || q.grade.result === 'correct' || q.skipAsMastered) fail('只有已判定的非正确作答可以补充错因。');
    const reason = text(input.reason, '当时的想法');
    if (store.get().tasks.some(t => t.owner.questionId === q.id && t.kind === 'grade' && activeTask(t))) fail('正在分析错因，请稍候。');
    const eventId = 'reason:' + q.id + ':' + hash(reason);
    if (q.userReason === reason && q.reasonStatus === 'saved') return { question: D.publicQuestion(q) };
    change(s => { const v = getQuestion(s, q.id); v.userReason = reason; v.reasonStatus = 'pending'; delete v.reasonError; });
    try { await enqueue('grade', gradeInput(store.get(), getQuestion(store.get(), q.id), { lockedGrade: q.grade }), { questionId: q.id, reason: true }, undefined, 'user', eventId); }
    catch (error) { change(s => { const v = getQuestion(s, q.id); v.reasonStatus = 'failed'; v.reasonError = error.message; }); }
    return { question: D.publicQuestion(getQuestion(store.get(), q.id)) };
  }
  async function createExam(input) {
    const requestId = text(input.requestId, '请求 ID'), state = store.get(), config = examConfig(input, state.settings, state.sources, true), signature = hash(config);
    const previous = Object.values(state.exams).find(e => e.requestId === requestId);
    if (previous) { if (previous.signature !== signature) fail('请求 ID 已用于另一份考试配置。'); return { examId: previous.id }; }
    const units = selectedUnits(state, config).filter(u => config.includeMastered || (u.mastery.score ?? 0) < .85);
    if (!units.length) fail('范围内暂无可用知识单元，请先同步内容或调整范围。');
    const scoped = units.filter(u => filterEvidence([u], config).length);
    if (!scoped.length) fail('所选范围内暂无可用来源证据。');
    if (config.requireCrossTree && new Set(scoped.flatMap(u => u.evidence.map(e => e.rootId))).size < 2) fail('可用知识证据不足两棵树，无法生成跨树试题。');
    const exam = { id: 'exam_' + randomUUID(), title: '正在命题', config, requestId, signature, status: 'generating', createdAt: Date.now(), questionIds: [] };
    change(s => { s.exams[exam.id] = exam; });
    try { await enqueue('exam', examInput(state, scoped, config, config), { examId: exam.id }, 'exam:' + requestId); }
    catch (error) { change(s => { const v = getExam(s, exam.id); v.status = 'failed'; v.error = error.message; }); }
    return { examId: exam.id };
  }
  function examView(examId) {
    const exam = getExam(store.get(), text(examId, '考试 ID'));
    return Object.assign({}, exam, { questions: exam.questionIds.map(id => D.publicQuestion(getQuestion(store.get(), id))), summary: D.examSummary(store.get(), exam) });
  }
  const instructions = { analyze: 'analysisInstructions', exam: 'examInstructions', grade: 'gradeInstructions' };
  const schemas = { analyze: 'analysisSchema', exam: 'examSchema', grade: 'gradeSchema' };
  const validators = { analyze: 'validateAnalysis', exam: 'validateExam', grade: 'validateGrade' };
  for (const kind of ['analyze', 'exam', 'grade']) {
    const prompt = contracts[instructions[kind]];
    const schema = contracts[schemas[kind]];
    const validator = contracts[validators[kind]];
    if (typeof prompt !== 'string') fail('智能复习 worker 提示词缺失：' + instructions[kind]);
    if (!schema || typeof schema !== 'object') fail('智能复习 worker schema 缺失：' + schemas[kind]);
    if (typeof validator !== 'function') fail('智能复习 worker 校验器缺失：' + validators[kind]);
    ctx.cleanup(ctx.workers.register({ id: definitions[kind], instructions: prompt, resultSchema: schema, validateResult: validator }));
  }
  register('get-state', () => { scanSources(); return view(); });
  register('sync-status', () => { scanSources(); const s = store.get(); return { changedSessionIds: pendingSourceIds(s), busy: analysisBusy(s) }; });
  register('get-review-annotations', ({ sessionId }) => {
    if (typeof sessionId !== 'string' || !sessionId) fail('会话 ID 无效。');
    const annotations = own(store.get().annotations, sessionId) || {};
    return Object.fromEntries(Object.entries(annotations).map(([messageId, note]) => [messageId, { summary: note.summary || '', doubt: note.doubt || '', updatedAt: note.updatedAt || null }]));
  });
  register('get-tree-summaries', ({ rootId }) => {
    if (typeof rootId !== 'string' || !rootId) fail('对话树 ID 无效。');
    const s = store.get(), result = {};
    for (const session of ctx.learning.listSessions()) {
      if ((session.branch?.rootChatId ?? session.id) !== rootId) continue;
      const notes = own(s.annotations, session.id) || {};
      const summaries = Object.fromEntries(Object.entries(notes).filter(([, note]) => typeof note?.summary === 'string' && note.summary.trim()).map(([messageId, note]) => [messageId, note.summary.trim()]));
      if (Object.keys(summaries).length) result[session.id] = summaries;
    }
    return result;
  });
  register('get-tree-outline', ({ sessionId }) => {
    const id = text(sessionId, '会话 ID'), session = ctx.learning.getSession(id);
    if (!session) fail('找不到这棵对话树。');
    const rootId = own(store.get().sources, id)?.rootId ?? session.branch?.rootChatId ?? session.id;
    const unit = Object.values(store.get().knowledgeUnits).find(item => item.key === 'tree-outline:' + rootId && item.status === 'active' && item.evidence.some(evidence => !evidence.missing && !evidence.stale));
    return { rootId, unit: unit ? unitSnapshot(unit) : null };
  });
  register('save-review-annotation', input => {
    const sessionId = text(input.sessionId, '会话 ID'), messageId = text(input.messageId, '回复 ID');
    for (const field of ['summary', 'doubt']) if (input[field] !== undefined && (typeof input[field] !== 'string' || input[field].length > 20000)) fail(`${field === 'summary' ? '总结' : '疑惑'}批注须为不超过 20000 字符的文本。`);
    const record = ctx.learning.getSession(sessionId);
    if (!record || !record.messages.some(message => message.id === messageId && message.role === 'assistant')) fail('找不到对应的模型回复。');
    const previous = own(own(store.get().annotations, sessionId) || {}, messageId) || {};
    const summary = (input.summary === undefined ? previous.summary || '' : input.summary).trim();
    const doubt = (input.doubt === undefined ? previous.doubt || '' : input.doubt).trim();
    const doubtChanged = (previous.doubt || '') !== doubt;
    change(s => {
      s.annotations[sessionId] ||= {};
      if (summary || doubt) s.annotations[sessionId][messageId] = { summary, doubt, updatedAt: Date.now() };
      else { delete s.annotations[sessionId][messageId]; if (!Object.keys(s.annotations[sessionId]).length) delete s.annotations[sessionId]; }
    });
    if (doubtChanged) scanSources();
    return { summary, doubt, updatedAt: own(own(store.get().annotations, sessionId) || {}, messageId)?.updatedAt || null };
  });
  register('add-card-highlight', input => {
    const unitId = text(input.unitId, '知识单元 ID'), unit = getUnit(store.get(), unitId);
    const quote = text(input.quote, '划线内容'), before = typeof input.before === 'string' ? input.before.slice(-120) : '', after = typeof input.after === 'string' ? input.after.slice(0, 120) : '';
    if (quote.length > 2000) fail('划线内容不能超过 2000 字符。');
    if (!unit.statement.includes(quote)) fail('划线内容必须是知识单元正文中的连续文本。');
    const notes = own(store.get().cardNotes, unit.id) || { highlights: [], questions: [] };
    if (notes.highlights.some(item => item.quote === quote && item.before === before && item.after === after)) return structuredClone(notes.highlights);
    if (notes.highlights.length >= 100) fail('每个知识单元最多保存 100 处划线。');
    const highlight = { id: 'highlight_' + randomUUID(), quote, before, after, createdAt: Date.now() };
    change(state => { state.cardNotes[unit.id] ||= { highlights: [], questions: [] }; state.cardNotes[unit.id].highlights.push(highlight); });
    return structuredClone(own(store.get().cardNotes, unit.id).highlights);
  });
  register('remove-card-highlight', ({ unitId, highlightId }) => {
    const unit = getUnit(store.get(), text(unitId, '知识单元 ID')), id = text(highlightId, '划线 ID');
    change(state => { const notes = own(state.cardNotes, unit.id); if (notes) notes.highlights = notes.highlights.filter(item => item.id !== id); });
    return structuredClone(own(store.get().cardNotes, unit.id)?.highlights || []);
  });
  register('save-card-question', input => {
    const unit = getUnit(store.get(), text(input.unitId, '知识单元 ID')), value = text(input.text, '提问');
    if (value.length > 4000) fail('提问不能超过 4000 字符。');
    const questionId = typeof input.questionId === 'string' && input.questionId ? input.questionId : 'card-question_' + randomUUID();
    change(state => {
      state.cardNotes[unit.id] ||= { highlights: [], questions: [] };
      const notes = state.cardNotes[unit.id], previous = notes.questions.find(item => item.id === questionId);
      const record = { id: questionId, text: value, createdAt: previous?.createdAt || Date.now(), updatedAt: Date.now() };
      if (previous) notes.questions[notes.questions.indexOf(previous)] = record;
      else { if (notes.questions.length >= 100) fail('每个知识单元最多保存 100 个提问。'); notes.questions.push(record); }
    });
    return structuredClone(own(store.get().cardNotes, unit.id).questions);
  });
  register('delete-card-question', ({ unitId, questionId }) => {
    const unit = getUnit(store.get(), text(unitId, '知识单元 ID')), id = text(questionId, '提问 ID');
    change(state => { const notes = own(state.cardNotes, unit.id); if (notes) notes.questions = notes.questions.filter(item => item.id !== id); });
    return structuredClone(own(store.get().cardNotes, unit.id)?.questions || []);
  });
  register('get-catalog', () => ctx.inference.catalog());
  register('sync-content', input => syncContent('user', input));
  register('save-settings', patch => { change(s => { s.settings = validateSettings(patch, s.settings, s.sources); }); return view(); });
  register('next-review', nextReview);
  register('start-review-question', nextReview);
  register('record-card-rating', recordCardRating);
  register('submit-review', () => fail('复习已改为知识单元卡片，请重新打开今日复习。'));
  register('submit-exam-answer', input => submit(input, 'exam'));
  register('record-review-reason', input => recordReason(input, 'review'));
  register('record-exam-reason', input => recordReason(input, 'exam'));
  register('get-review-history', ({ rootId, branchId, unitId } = {}) => view().history.filter(r => (!rootId || r.rootIds.includes(rootId)) && (!branchId || r.sessionIds.includes(branchId)) && (!unitId || r.unitIds.includes(unitId))));
  register('create-exam', createExam);
  register('get-exam', ({ examId }) => examView(examId));
  register('get-exam-history', ({ rootId } = {}) => view().exams.filter(exam => !rootId || exam.config.rootIds.includes(rootId)));
  register('skip-exam-question', ({ questionId }) => {
    change(s => { const q = getQuestion(s, text(questionId, '题目 ID')), exam = getExam(s, q.examId); if (q.mode !== 'exam' || exam.status !== 'active' || q.status !== 'ready') fail('只能跳过尚未提交的考试题。'); q.status = 'skipped'; q.skippedAt = Date.now(); });
    return { question: D.publicQuestion(getQuestion(store.get(), questionId)) };
  });
  register('finish-exam', ({ examId }) => {
    change(s => { const exam = getExam(s, text(examId, '考试 ID')); if (exam.status === 'finished') return; if (exam.status !== 'active') fail('考试尚未准备好。'); if (exam.questionIds.some(id => ['grading', 'grading-failed'].includes(getQuestion(s, id).status))) fail('有题目尚未完成判分，请先等待或重试。'); if (exam.questionIds.some(id => getQuestion(s, id).status === 'ready')) fail('请先作答或明确跳过每一道题，再结束考试。'); exam.status = 'finished'; exam.finishedAt = Date.now(); exam.summary = D.examSummary(s, exam); });
    return examView(examId);
  });
  register('retry-task', async ({ taskId }) => {
    const old = store.get().tasks.find(t => t.id === taskId) ?? fail('找不到任务。');
    if (old.status !== 'failed') fail('只能重试失败任务。');
    if (old.kind === 'analyze') fail('请在待同步会话条目的右键菜单中重新发起同步。');
    if (old.kind === 'review') fail('复习已改为知识单元卡片，不再生成复习题。');
    if (!old.input) fail('任务数据不可用，请重新开始。');
    change(s => {
      if (old.kind === 'exam') { const exam = getExam(s, old.owner.examId); exam.status = 'generating'; delete exam.error; }
      if (old.owner.cardReviewId) { const review = s.reviews.find(item => item.id === old.owner.cardReviewId); if (review) { review.status = 'scheduling'; delete review.error; } }
      if (old.owner.questionId) {
        const q = getQuestion(s, old.owner.questionId);
        if (old.owner.reason) { q.reasonStatus = 'pending'; delete q.reasonError; }
        else { q.status = old.kind === 'review' ? 'generating' : old.kind === 'grade' ? 'grading' : q.status; delete q.error; }
      }
    });
    try { await enqueue(old.kind, old.input, old.owner, undefined, old.purpose, old.eventId || old.requestId); }
    catch (error) {
      change(s => {
        if (old.kind === 'exam') { const exam = getExam(s, old.owner.examId); exam.status = 'failed'; exam.error = error.message; }
        if (old.owner.cardReviewId) { const review = s.reviews.find(item => item.id === old.owner.cardReviewId); if (review) { review.status = 'failed'; review.error = error.message; } }
        if (old.owner.questionId) {
          const q = getQuestion(s, old.owner.questionId);
          if (old.owner.reason) { q.reasonStatus = 'failed'; q.reasonError = error.message; }
          else { q.status = old.kind === 'review' ? 'generation-failed' : old.kind === 'grade' ? 'grading-failed' : q.status; q.error = error.message; }
        }
      });
      throw error;
    }
    return view();
  });
  const interval = setInterval(() => { if (!disposed) { try { reconcile(); } catch { /* next tick retries */ } } }, 3000);
  ctx.cleanup(() => { disposed = true; clearInterval(interval); for (const stop of subscriptions.values()) stop(); subscriptions.clear(); });
  reconcile();
}
module.exports = { activate };
