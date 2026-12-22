'use strict';
const { randomUUID } = require('node:crypto');
const { hash } = require('./sources.cjs');
const schedule = require('./schedule.cjs');
const fail = message => { throw new Error(message); };
const own = (map, key) => Object.hasOwn(map, key) ? map[key] : undefined;
const text = (v, label) => typeof v === 'string' && v.trim() ? v.trim() : fail(`${label}不能为空。`);
const uniq = list => [...new Set(list)];
const getUnit = (s, id) => own(s.knowledgeUnits, id) ?? fail('找不到知识单元。');
const getQuestion = (s, id) => own(s.questions, id) ?? fail('找不到题目。');
const getExam = (s, id) => own(s.exams, id) ?? fail('找不到考试。');
function evidenceOf(s, item) {
  if (item.evidenceRefId) {
    const previous = Object.values(s.knowledgeUnits).flatMap(u => u.evidence).find(e => e.id === item.evidenceRefId);
    if (!previous) fail('引用的知识单元证据已不可用，请重新同步。');
    return structuredClone(previous);
  }
  const source = own(s.sources, item.sessionId), message = source?.messages.find(m => m.id === item.messageId);
  const previous = Object.values(s.knowledgeUnits).flatMap(u => u.evidence).find(e => e.sessionId === item.sessionId && e.messageId === item.messageId);
  if (!source || (!message && !previous)) fail('来源证据已不可用，请重新同步。');
  return { id: `ev_${hash([item.sessionId, item.messageId, item.role, item.excerpt]).slice(0, 24)}`, ...item, rootId: source.rootId, sourceTitle: source.title, branchPath: source.branchPath, messageFingerprint: message?.fingerprint ?? previous.messageFingerprint, at: message?.at ?? previous.at };
}
function refreshProvenance(s) {
  for (const u of Object.values(s.knowledgeUnits)) {
    for (const e of u.evidence) {
      const source = own(s.sources, e.sessionId), message = source?.messages.find(m => m.id === e.messageId);
      e.missing = !source || source.missing || !message;
      e.stale = Boolean(message && e.messageFingerprint !== message.fingerprint);
      if (source) { e.rootId = source.rootId; e.branchPath = source.branchPath; e.sourceTitle = source.title; }
    }
    u.rootIds = uniq(u.evidence.map(e => e.rootId));
    u.sessionIds = uniq(u.evidence.map(e => e.sessionId));
  }
}
function applyUnits(s, items, at, parameters) {
  const byKey = new Map(Object.values(s.knowledgeUnits).map(u => [u.key, u]));
  for (const item of items) {
    let u = byKey.get(item.key);
    const evidence = item.evidence.map(e => evidenceOf(s, e));
    if (!u) {
      const initialInterval = schedule.newUnitIntervalHours(item, parameters);
      u = { id: `ku_${randomUUID()}`, key: item.key, version: 1, status: 'active', createdAt: at, evidence: [], derivedFrom: [], versions: [], history: [], mastery: { score: null, due: at + initialInterval * 3600000, lastIntervalHours: initialInterval, reps: 0, lapses: 0, lastReviewedAt: null } };
      s.knowledgeUnits[u.id] = u; byKey.set(u.key, u);
    } else if (item.materialChange && ['title', 'statement', 'kind'].some(key => u[key] !== item[key])) {
      u.versions.push({ version: u.version, title: u.title, statement: u.statement, evidence: structuredClone(u.evidence), at: u.updatedAt, retiredAt: at });
      const initialInterval = schedule.newUnitIntervalHours(item, parameters);
      u.version++; u.mastery.due = Math.min(u.mastery.due || Infinity, at + initialInterval * 3600000); u.mastery.lastIntervalHours = initialInterval;
      u.mastery.pendingVersion = u.version;
      for (const q of Object.values(s.questions)) if (q.mode === 'review' && q.unitVersions[u.id] && q.status === 'ready') { q.status = 'superseded'; q.error = '知识已更新，请生成新题。'; }
    }
    Object.assign(u, { title: item.title, statement: item.statement, kind: item.kind, tags: uniq(item.tags), importance: item.importance, difficulty: item.difficulty, learnerFriction: item.learnerFriction, rationale: item.rationale, updatedAt: at });
    for (const e of evidence) {
      const index = u.evidence.findIndex(old => old.id === e.id);
      if (index < 0) u.evidence.push(e);
      else if (u.evidence[index].messageFingerprint !== e.messageFingerprint) u.evidence[index] = e;
    }
  }
  for (const item of items) {
    const u = byKey.get(item.key);
    u.derivedFrom = uniq([...u.derivedFrom, ...item.derivedFromKeys.map(k => byKey.get(k)?.id).filter(id => id && id !== u.id)]);
  }
  refreshProvenance(s); return byKey;
}
function applyEvolution(s, operations, at) {
  const byKey = new Map(Object.values(s.knowledgeUnits).map(u => [u.key, u]));
  for (const op of operations) {
    const targets = op.toKeys.map(k => byKey.get(k));
    for (const key of op.fromKeys) {
      const u = byKey.get(key); if (!u) fail('演化原单元不存在。');
      u.status = 'superseded'; u.successors = targets.map(t => t.id); u.evolutionReason = op.reason;
      u.history.push({ kind: 'evolution', type: op.type, at, to: u.successors, reason: op.reason });
      for (const target of targets) {
        target.predecessors = uniq([...(target.predecessors ?? []), u.id]);
        // Do not copy a parent's passing grade onto a novel split/synthesis.
        // Its retained history remains available through predecessor references.
      }
      for (const q of Object.values(s.questions)) if (q.mode === 'review' && q.unitVersions[u.id] && q.status === 'ready') q.status = 'superseded';
    }
  }
}
function unitSnapshot(u) {
  return { id: u.id, key: u.key, version: u.version, title: u.title, statement: u.statement, kind: u.kind, importance: u.importance, difficulty: u.difficulty, learnerFriction: u.learnerFriction ?? 0, rationale: u.rationale, tags: u.tags, evidence: structuredClone(u.evidence), derivedFrom: u.derivedFrom, rootIds: u.rootIds, status: u.status, mastery: structuredClone(u.mastery), predecessors: u.predecessors ?? [] };
}
function selectedUnits(s, scope = {}) {
  const roots = scope.rootIds ?? [], branches = scope.branchIds ?? [];
  return Object.values(s.knowledgeUnits).filter(u => u.status === 'active' && u.evidence.some(e => !e.missing && !e.stale) && (!roots.length || u.rootIds.some(id => roots.includes(id))) && (!branches.length || u.sessionIds.some(id => branches.includes(id))));
}
function filterEvidence(units, scope = {}) {
  const roots = scope.rootIds ?? [], branches = scope.branchIds ?? [];
  return uniq(units.flatMap(u => u.evidence.filter(e => !e.missing && !e.stale && (!roots.length || roots.includes(e.rootId)) && (!branches.length || branches.includes(e.sessionId))).map(e => e.id)))
    .map(id => units.flatMap(u => u.evidence).find(e => e.id === id));
}
function learningHistory(s, unitIds) {
  const ids = new Set(unitIds), expanded = new Set(unitIds);
  const addParents = id => { for (const p of own(s.knowledgeUnits, id)?.predecessors ?? []) if (!expanded.has(p)) { expanded.add(p); addParents(p); } };
  for (const id of ids) addParents(id);
  return s.reviews.filter(r => r.grade && r.unitIds.some(id => expanded.has(id))).map(r => ({
    id: r.id, kind: r.kind, at: r.at, unitVersions: r.unitVersions, question: r.questionId ? own(s.questions, r.questionId)?.prompt ?? '' : '知识卡片：' + (r.cardTitle || ''), cardRating: r.cardRating,
    answer: r.answer, skipAsMastered: r.skipAsMastered, grade: r.grade, userReason: r.userReason ?? '', reasonHistory: r.reasonHistory ?? [],
  }));
}
function freezeQuestion(item, units, evidence, mode, extra = {}) {
  const targets = units.filter(u => item.knowledgeUnitKeys.includes(u.key));
  return { id: `q_${randomUUID()}`, mode, status: 'ready', createdAt: Date.now(), ...structuredClone(item), ...extra,
    units: targets.map(unitSnapshot), unitIds: targets.map(u => u.id), unitVersions: Object.fromEntries(targets.map(u => [u.id, u.version])),
    evidence: structuredClone(evidence.filter(e => item.evidenceIds.includes(e.id))),
  };
}
function publicQuestion(q) {
  const revealed = ['graded', 'skipped'].includes(q.status);
  const { answerSpec, explanation, designReason, units, ...rest } = q;
  const safe = { ...rest };
  if (!revealed) { delete safe.rawAnswer; delete safe.userReason; delete safe.grade; delete safe.reviewId; }
  return { ...safe, ...(q.status === 'skipped' && q.mode === 'exam' ? { evidence: [] } : { evidence: revealed ? rest.evidence : [] }),
    options: answerSpec.options, multiple: answerSpec.correctOptionIds.length > 1,
    ...(revealed && q.status !== 'skipped' ? { explanation, designReason, standardAnswer: answerSpec.answer } : {}),
    ...(q.mode === 'review' ? { targetTitle: units[0]?.title, sourceRefs: uniq(q.evidence.map(e => e.sessionId)).map(sessionId => { const evidence = q.evidence.find(e => e.sessionId === sessionId); return { sessionId, sourceTitle: evidence.sourceTitle, branchPath: evidence.branchPath }; }) } : {}),
  };
}
function examSummary(s, exam) {
  const questions = exam.questionIds.map(id => getQuestion(s, id)), graded = questions.filter(q => q.status === 'graded');
  const reviews = graded.map(q => s.reviews.find(r => r.id === q.reviewId)).filter(Boolean);
  const aggregate = groupIds => groupIds.map(id => {
    const records = reviews.filter(r => r.rootIds.includes(id));
    return { id, answered: records.length, score: records.length ? records.reduce((sum, r) => sum + r.grade.score, 0) / records.length : null };
  });
  const unitIds = uniq(reviews.flatMap(r => r.grade.assessments.filter(a => a.result !== 'not-assessed').map(a => a.unitId)));
  return { answered: graded.length, skipped: questions.filter(q => q.status === 'skipped').length, total: questions.length,
    score: reviews.length ? reviews.reduce((sum, r) => sum + r.grade.score, 0) / reviews.length : null,
    roots: aggregate(uniq([...(exam.config.rootIds || []), ...reviews.flatMap(r => r.rootIds)])),
    units: unitIds.map(id => ({ id, title: own(s.knowledgeUnits, id)?.title ?? id, assessments: reviews.flatMap(r => r.grade.assessments.filter(a => a.unitId === id && a.result !== 'not-assessed')), due: own(s.knowledgeUnits, id)?.mastery.due })),
  };
}
module.exports = { fail, own, text, uniq, getUnit, getQuestion, getExam, evidenceOf, refreshProvenance, applyUnits, applyEvolution, unitSnapshot, selectedUnits, filterEvidence, learningHistory, freezeQuestion, publicQuestion, examSummary };
