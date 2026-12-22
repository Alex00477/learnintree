const make = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
const message = error => error instanceof Error ? error.message : String(error);
const uid = () => crypto.randomUUID();
const formatDate = value => value ? new Date(value).toLocaleString() : '未安排';
const formatDue = value => value ? new Date(value).toLocaleString() : '未安排';
const pct = value => Number.isFinite(value) ? Math.round(value * 100) + '%' : '未评估';
const types = { choice: '选择题', 'true-false': '判断题', short: '简答题', explain: '解释题', compare: '比较题', diagnose: '诊断题', scenario: '场景题', sequence: '步骤题' };

export function activate(ctx) {
  const registrations = [];
  const renderTargets = new WeakMap();
  const mountedViews = new Set();
  let snapshot = null, activeTab = 'review', currentQuestion = null, currentCard = null, currentRunId = null, revealedCardId = null, ratingCardId = '', selectedRating = 0, selectedCardText = null, currentExam = null, examIndex = 0, refreshPending = null, reviewRootId = '', reviewBranchIds = new Set(), contentRootId = '', contentBranchId = '', contentFocusUnitId = '', contentNotice = '';
  let syncableSessionIds = new Set(), syncBusy = false, syncStatusPending = null;
  const rootIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 5.5v15M8 7h8M8 11h8"/></svg>';
  function on(parent, type, listener, signal) { parent.addEventListener(type, listener); if (signal) signal.addEventListener('abort', () => parent.removeEventListener(type, listener), { once: true }); }
  async function call(operation, input) { return ctx.call(operation, input); }
  async function refreshSyncAvailability() {
    if (syncStatusPending) return syncStatusPending;
    syncStatusPending = call('sync-status').then(value => {
      if (ctx.signal.aborted) return;
      syncableSessionIds = new Set(value.changedSessionIds || []);
      syncBusy = Boolean(value.busy);
      ctx.refreshActions();
    }).catch(() => {}).finally(() => { syncStatusPending = null; });
    return syncStatusPending;
  }
  async function refresh() {
    if (refreshPending) return refreshPending;
    refreshPending = call('get-state').then(async value => { if (ctx.signal.aborted) return; snapshot = value; if (value.activeCard && currentCard?.unitId === value.activeCard.unitId) currentCard = value.activeCard; else if (!currentCard) currentCard = value.activeCard || null; if (currentCard) currentRunId = currentCard.runId; syncableSessionIds = new Set(value.sync?.availableSessionIds || []); syncBusy = Boolean(value.sync?.busy); ctx.refreshActions(); if (currentQuestion) currentQuestion = (value.questions || []).find(q => q.id === currentQuestion.id) || currentQuestion; if (currentExam?.id) { try { currentExam = await call('get-exam', { examId: currentExam.id }); } catch { /* The saved exam view remains available. */ } } }).catch(error => { if (!ctx.signal.aborted) snapshot = Object.assign({}, snapshot, { error: message(error) }); }).finally(() => { refreshPending = null; });
    return refreshPending;
  }
  function button(parent, label, action, signal = ctx.signal, options) {
    const node = make('button', 'ar-button ' + (options?.secondary ? 'ar-button-secondary' : ''), label); node.type = 'button'; if (options?.disabled) node.disabled = true; parent.append(node);
    on(node, 'click', async () => { if (node.disabled || signal.aborted) return; node.disabled = true; try { await action(); } catch (error) { showError(message(error)); } finally { if (!signal.aborted) node.disabled = false; } }, signal); return node;
  }
  function input(parent, label, value, type, signal) { const wrap = make('label', 'ar-field'), title = make('span', 'ar-label', label), node = make(type === 'textarea' ? 'textarea' : 'input', 'ar-input'); if (type !== 'textarea') node.type = type || 'text'; node.value = value ?? ''; wrap.append(title, node); parent.append(wrap); return node; }
  function showError(text) { const node = document.querySelector('.ar-root .ar-error'); if (node) node.textContent = text || ''; }
  function section(title, subtitle) { const card = make('section', 'ar-card'), heading = make('div', 'ar-card-heading'), h = make('h2', null, title); heading.append(h); if (subtitle) heading.append(make('p', 'ar-muted', subtitle)); card.append(heading); return card; }
  function mountMarkdown(parent, text, signal) { const node = make('div', 'ar-markdown'); parent.append(node); if (typeof ctx.ui?.mountMarkdown !== 'function') { node.textContent = text || ''; return null; } const handle = ctx.ui.mountMarkdown(node, { text: text || '' }, { signal }); signal.addEventListener('abort', () => handle.dispose(), { once: true }); return handle; }
  function rootsOf(state) { return [...new Set((state.sources || []).map(source => source.rootId))].map(id => state.sources.find(source => source.id === id)).filter(Boolean); }
  function sourceLabel(source) { return (source.branchPath ? '分支 ' + source.branchPath + ' · ' : '') + source.title; }
  function openSource(sourceId) { if (sourceId) ctx.app.openSession(sourceId); }
  function sourceLinks(parent, evidence, signal) {
    if (!evidence?.length) return;
    const box = make('div', 'ar-sources'), heading = make('div', 'ar-muted', '来源证据'); box.append(heading);
    const seen = new Set();
    for (const item of evidence) { const key = item.sessionId + ':' + item.messageId; if (seen.has(key)) continue; seen.add(key); const row = make('button', 'ar-source', (item.sourceTitle || item.sessionId) + (item.branchPath ? ' · 分支 ' + item.branchPath : '') + '：' + item.excerpt); row.type = 'button'; on(row, 'click', () => openSource(item.sessionId), signal); box.append(row); }
    parent.append(box);
  }
  function tabs(parent, signal) {
    const bar = make('div', 'ar-tabs'); [['review', '今日复习'], ['exam', '考试'], ['content', '学习内容'], ['history', '历史记录'], ['settings', '设置']].forEach(([id, label]) => { const node = make('button', 'ar-tab ' + (activeTab === id ? 'is-active' : ''), label); node.type = 'button'; on(node, 'click', () => { activeTab = id; currentQuestion = null; render(parent, signal); }, signal); bar.append(node); }); parent.append(bar);
  }
  function renderQuestion(parent, q, mode, signal) {
    if (!q) { parent.append(make('p', 'ar-muted', '当前没有可复习的题目。')); return; }
    const card = section((mode === 'exam' ? '考试题' : '复习题') + ' · ' + (types[q.type] || q.type), q.status === 'grading' ? '模型正在判定答案…' : q.status === 'graded' ? '已判定' : '');
    card.classList.add('ar-question');
    if (q.targetTitle) card.append(make('div', 'ar-chip', '目标：' + q.targetTitle));
    mountMarkdown(card, q.prompt, signal);
    if (mode === 'review' && q.sourceRefs?.length) { const refs = make('div', 'ar-review-source-list'); refs.append(make('span', 'ar-muted', '来源范围')); q.sourceRefs.forEach(source => button(refs, (source.branchPath ? '分支 ' + source.branchPath + ' · ' : '') + source.sourceTitle, () => openSource(source.sessionId), signal, { secondary: true })); card.append(refs); }
    const answer = make('div', 'ar-answer');
    if (Array.isArray(q.options) && q.options.length) q.options.forEach(option => { const label = make('label', 'ar-option'), radio = make('input'), optionText = make('div', 'ar-option-text'); radio.type = q.multiple ? 'checkbox' : 'radio'; radio.name = q.id; radio.value = option.id; label.append(radio, optionText); mountMarkdown(optionText, option.text, signal); answer.append(label); });
    else { const area = make('textarea', 'ar-input ar-answer-input'); area.placeholder = '写下你的答案…'; if (q.rawAnswer && typeof q.rawAnswer === 'string') area.value = q.rawAnswer; answer.append(area); }
    card.append(answer);
    if (q.status === 'ready') {
      const actions = make('div', 'ar-actions');
      button(actions, '提交答案', async () => { const values = [...answer.querySelectorAll('input:checked')].map(node => node.value); const area = answer.querySelector('textarea'); const value = values.length ? values : area?.value || ''; const result = await call(mode === 'exam' ? 'submit-exam-answer' : 'submit-review', { questionId: q.id, answer: value, requestId: uid() }); currentQuestion = result.question; await refresh(); render(parent.parentElement, signal); });
      if (mode === 'review') button(actions, '跳过，按会了处理', async () => { const result = await call('submit-review', { questionId: q.id, skip: true, requestId: uid() }); currentQuestion = result.question; await refresh(); render(parent.parentElement, signal); }, signal, { secondary: true });
      if (mode === 'exam') button(actions, '跳过本题', async () => { await call('skip-exam-question', { questionId: q.id }); await loadExam(currentExam.id); render(parent.parentElement, signal); }, signal, { secondary: true });
      card.append(actions);
    }
    if (q.status === 'grading') card.append(make('p', 'ar-muted', '已提交，正在结合历史记录和知识难度判断掌握度及下一次复习时间。'));
    if (q.status === 'skipped' && mode === 'exam') card.append(make('p', 'ar-muted', '本题已跳过，未计入考试成绩和掌握判断。'));
    if (q.error && ['generation-failed', 'grading-failed', 'superseded'].includes(q.status)) { card.append(make('p', 'ar-error', q.error)); if (q.taskId) { const retry = make('div', 'ar-actions'); button(retry, '重试任务', async () => { await call('retry-task', { taskId: q.taskId }); await refresh(); render(parent.parentElement, signal); }, signal, { secondary: true }); card.append(retry); } }
    if (q.status === 'graded') {
      const result = make('div', 'ar-feedback ' + (q.grade?.result === 'correct' ? 'ar-good' : 'ar-bad'));
      result.append(make('strong', null, q.grade?.result === 'correct' ? '答对' : q.grade?.result === 'partial' ? '部分正确' : '答错'));
      const feedback = make('div', 'ar-feedback-copy'); mountMarkdown(feedback, q.grade?.feedback || '', signal); result.append(feedback);
      if (q.explanation) { const explanation = make('div', 'ar-explanation'); explanation.append(make('strong', 'ar-muted', '解析')); const body = make('div', 'ar-markdown'); mountMarkdown(body, q.explanation, signal); explanation.append(body); result.append(explanation); }
      const standard = make('div', 'ar-standard-answer'); standard.append(make('strong', 'ar-muted', '标准答案')); mountMarkdown(standard, q.standardAnswer || '', signal); result.append(standard);
      card.append(result);
      if (q.grade?.result !== 'correct' && !q.skipAsMastered) { const reason = input(card, '解释一下我当时的想法（可选）', q.userReason || '', 'textarea', signal); const actions = make('div', 'ar-actions'); button(actions, q.reasonStatus === 'pending' ? '正在分析…' : '提交错因', async () => { await call(mode === 'exam' ? 'record-exam-reason' : 'record-review-reason', { questionId: q.id, reason: reason.value }); await refresh(); render(parent.parentElement, signal); }, signal, { secondary: true }); card.append(actions); }
      const assessments = q.grade?.assessments || []; if (assessments.length) { const list = make('ul', 'ar-assessments'); assessments.forEach(item => list.append(make('li', null, item.knowledgeUnitKey + '：' + item.result + '；五档排期评分 ' + (item.rating ?? '未评估') + '/5；下次复习：' + formatDue(item.nextDue)))); card.append(list); }
      if (q.reasonError) card.append(make('p', 'ar-error', q.reasonError));
      sourceLinks(card, q.evidence, signal);
      if (mode === 'review') { const actions = make('div', 'ar-actions'); button(actions, '下一题', async () => { const result = await call('next-review', { runId: q.runId, rootIds: q.scope?.rootIds || [], branchIds: q.scope?.branchIds || [] }); currentQuestion = result.question; await refresh(); render(parent.parentElement, signal); }); card.append(actions); }
    }
    parent.append(card);
  }
  function renderReview(parent, state, signal) {
    const card = section('今日复习', '知识单元独立于节点和分支，题目会根据个人薄弱点、内容脉络和历史掌握情况变化。');
    const roots = rootsOf(state), scope = make('div', 'ar-review-scope');
    scope.append(make('span', 'ar-label', '复习范围'));
    const rootSelect = make('select', 'ar-input'), all = make('option', null, '所有对话树'); all.value = ''; rootSelect.append(all);
    roots.forEach(root => { const option = make('option', null, root.title); option.value = root.id; option.selected = root.id === reviewRootId; rootSelect.append(option); });
    scope.append(rootSelect);
    const branches = make('div', 'ar-checks'), branchRows = [];
    branches.append(make('span', 'ar-label', '分支范围（不选表示整棵树）'));
    state.sources.filter(source => source.branchPath).forEach(source => {
      const label = make('label', 'ar-check'), node = make('input');
      node.type = 'checkbox'; node.value = source.id; node.dataset.rootId = source.rootId; node.checked = reviewBranchIds.has(source.id);
      label.append(node, make('span', null, sourceLabel(source))); branchRows.push(label); branches.append(label);
    });
    const syncBranches = () => { branchRows.forEach(row => { const node = row.querySelector('input'); row.hidden = Boolean(reviewRootId && node.dataset.rootId !== reviewRootId); if (row.hidden) node.checked = false; }); reviewBranchIds = new Set(branchRows.map(row => row.querySelector('input')).filter(node => node.checked).map(node => node.value)); };
    on(rootSelect, 'change', () => { reviewRootId = rootSelect.value; syncBranches(); currentQuestion = null; render(parent.parentElement, signal); }, signal); on(branches, 'change', () => { syncBranches(); currentQuestion = null; render(parent.parentElement, signal); }, signal); syncBranches();
    scope.append(branches); card.append(scope);
    const syncBatch = state.sync.batch, syncing = state.sync.status === 'running' && Boolean(syncBatch);
    const toolbar = make('div', 'ar-actions');
    button(toolbar, '开始复习', async () => {
      const selected = { rootIds: reviewRootId ? [reviewRootId] : [], branchIds: [...reviewBranchIds] };
      const result = await call('next-review', selected); currentQuestion = result.question; await refresh(); render(parent, signal);
    });
    card.append(toolbar);
    const changedCount = state.sync.availableSessionIds?.length || 0;
    card.append(make('p', 'ar-muted', changedCount ? '发现 ' + changedCount + ' 个会话有待纳入复习的内容。请在左侧对应会话条目上右键，选择“同步以供复习”；只有该操作会启动内容分析。' : syncing ? '正在处理你从会话右键菜单发起的同步。' : state.sync.lastError ? '上次同步未完成；可在待同步会话的右键菜单中再次发起。' : '目前没有待同步内容。'));
    if (syncBatch) {
      const progress = make('div', 'ar-sync-progress'), total = Math.max(1, syncBatch.total || 1), completed = Math.min(total, Math.max(0, syncBatch.index || 0));
      const label = make('span', 'ar-muted', (state.sync.status === 'failed' ? '同步中断' : '同步进度') + '：' + completed + '/' + total + ' 块已完成（含最后的综合分析）');
      const bar = make('progress'); bar.max = total; bar.value = completed; bar.setAttribute('aria-label', label.textContent);
      progress.append(label, bar); card.append(progress);
    }
    const due = state.units.filter(unit => unit.mastery?.due <= Date.now() && (!reviewRootId || unit.rootIds?.includes(reviewRootId)) && (!reviewBranchIds.size || unit.sessionIds?.some(id => reviewBranchIds.has(id)))).length;
    const weak = state.units.filter(unit => unit.mastery?.score !== null && unit.mastery.score < .7 && (!reviewRootId || unit.rootIds?.includes(reviewRootId)) && (!reviewBranchIds.size || unit.sessionIds?.some(id => reviewBranchIds.has(id)))).length;
    card.append(make('p', 'ar-muted', '当前范围待复习：' + due + ' · 薄弱知识单元：' + weak + ' · 本轮上限：' + state.settings.reviewLimit));
    if (state.sync.lastError) card.append(make('p', 'ar-error', state.sync.lastError));
    parent.append(card);
    const sortedIds = values => [...(values || [])].sort();
    const sameIds = (left, right) => JSON.stringify(sortedIds(left)) === JSON.stringify(sortedIds(right));
    const selectedRoots = reviewRootId ? [reviewRootId] : [], selectedBranches = [...reviewBranchIds];
    const inScope = q => sameIds(q.scope?.rootIds, selectedRoots) && sameIds(q.scope?.branchIds, selectedBranches);
    if (currentQuestion && currentQuestion.mode === 'review' && !inScope(currentQuestion)) currentQuestion = null;
    const resumable = [...state.questions].reverse().find(q => ['ready', 'grading'].includes(q.status) && inScope(q));
    if (!currentQuestion && resumable) currentQuestion = resumable;
    renderQuestion(parent, currentQuestion, 'review', signal);
  }
  function maskedStatement(card) {
    let value = card.statement || ''; const ranges = [];
    for (const item of card.highlights || []) {
      if (!item.quote) continue; let search = 0, index = -1, best = -1;
      while ((search = value.indexOf(item.quote, search)) >= 0) {
        const before = item.before ? value.slice(Math.max(0, search - item.before.length), search) : '';
        const after = item.after ? value.slice(search + item.quote.length, search + item.quote.length + item.after.length) : '';
        const score = (item.before && before.endsWith(item.before) ? item.before.length : 0) + (item.after && after.startsWith(item.after) ? item.after.length : 0);
        if (score > best) { best = score; index = search; } search += item.quote.length;
      }
      if (index >= 0) ranges.push({ start: index, end: index + item.quote.length });
    }
    ranges.sort((a, b) => b.start - a.start);
    for (const range of ranges) value = value.slice(0, range.start) + '〔　　遮挡内容　　〕' + value.slice(range.end);
    return value;
  }
  function renderReviewCards(parent, state, signal) {
    const card = section('今日复习', '知识单元直接作为复习卡片。先看标题回忆，再揭晓内容并给出 1–5 分自评；评分和间隔由本地规则计算。');
    const roots = rootsOf(state), scope = make('div', 'ar-review-scope'); scope.append(make('span', 'ar-label', '复习范围'));
    const rootSelect = make('select', 'ar-input'), all = make('option', null, '所有对话树'); all.value = ''; rootSelect.append(all);
    roots.forEach(root => { const option = make('option', null, root.title); option.value = root.id; option.selected = root.id === reviewRootId; rootSelect.append(option); }); scope.append(rootSelect);
    const branches = make('div', 'ar-checks'), branchRows = []; branches.append(make('span', 'ar-label', '分支范围（不选表示整棵树）'));
    state.sources.filter(source => source.branchPath).forEach(source => { const label = make('label', 'ar-check'), node = make('input'); node.type = 'checkbox'; node.value = source.id; node.dataset.rootId = source.rootId; node.checked = reviewBranchIds.has(source.id); label.append(node, make('span', null, sourceLabel(source))); branchRows.push(label); branches.append(label); });
    const syncBranches = () => { branchRows.forEach(row => { const node = row.querySelector('input'); row.hidden = Boolean(reviewRootId && node.dataset.rootId !== reviewRootId); if (row.hidden) node.checked = false; }); reviewBranchIds = new Set(branchRows.map(row => row.querySelector('input')).filter(node => node.checked).map(node => node.value)); };
    on(rootSelect, 'change', () => { reviewRootId = rootSelect.value; syncBranches(); currentCard = null; currentRunId = null; render(parent.parentElement, signal); }, signal);
    on(branches, 'change', () => { syncBranches(); currentCard = null; currentRunId = null; render(parent.parentElement, signal); }, signal); syncBranches(); scope.append(branches); card.append(scope);
    const toolbar = make('div', 'ar-actions');
    button(toolbar, currentCard ? '继续本轮复习' : '开始复习', async () => {
      const selected = { rootIds: reviewRootId ? [reviewRootId] : [], branchIds: [...reviewBranchIds], ...(currentRunId ? { runId: currentRunId } : {}) };
      const result = await call('next-review', selected); currentCard = result.card || null; currentRunId = result.runId; revealedCardId = null; await refresh(); render(parent, signal);
    }); card.append(toolbar);
    const changedCount = state.sync.availableSessionIds?.length || 0, syncing = state.sync.status === 'running' && Boolean(state.sync.batch);
    card.append(make('p', 'ar-muted', changedCount ? '发现 ' + changedCount + ' 个会话有待纳入复习的内容。请在左侧对应会话条目上右键，选择“同步以供复习”；只有该操作会启动内容分析。' : syncing ? '正在处理你从会话右键菜单发起的同步。' : state.sync.lastError ? '上次同步未完成；可在待同步会话的右键菜单中再次发起。' : '目前没有待同步内容。'));
    if (state.sync.batch) { const progress = make('div', 'ar-sync-progress'), total = Math.max(1, state.sync.batch.total || 1), completed = Math.min(total, Math.max(0, state.sync.batch.index || 0)); const label = make('span', 'ar-muted', (state.sync.status === 'failed' ? '同步中断' : '同步进度') + '：' + completed + '/' + total + ' 块已完成（含最后的综合分析）'); const bar = make('progress'); bar.max = total; bar.value = completed; bar.setAttribute('aria-label', label.textContent); progress.append(label, bar); card.append(progress); }
    const inScope = unit => (!reviewRootId || unit.rootIds?.includes(reviewRootId)) && (!reviewBranchIds.size || unit.sessionIds?.some(id => reviewBranchIds.has(id)));
    const due = state.units.filter(unit => unit.mastery?.due <= Date.now() && inScope(unit)).length, weak = state.units.filter(unit => unit.mastery?.score !== null && unit.mastery.score < .7 && inScope(unit)).length;
    card.append(make('p', 'ar-muted', '当前范围待复习：' + due + ' · 薄弱知识单元：' + weak + ' · 本轮上限：' + state.settings.reviewLimit + ' 个单元'));
    if (state.sync.lastError) card.append(make('p', 'ar-error', state.sync.lastError)); parent.append(card);
    if (!currentCard && state.activeCard && (!reviewRootId || state.activeCard.sourceRefs.some(source => state.sources.find(item => item.id === source.sessionId)?.rootId === reviewRootId)) && (!reviewBranchIds.size || state.activeCard.sourceRefs.some(source => reviewBranchIds.has(source.sessionId)))) { currentCard = state.activeCard; currentRunId = state.activeCard.runId; }
    if (!currentCard) { if (!due) parent.append(make('p', 'ar-muted', state.units.length ? '当前没有到期的知识卡片。' : '还没有知识单元，请从对话右键菜单手动同步内容。')); return; }
    if (ratingCardId !== currentCard.unitId) { ratingCardId = currentCard.unitId; selectedRating = 0; }
    const item = section('知识单元卡片', '先自行回忆；揭晓后选择数字评分。'); item.append(make('div', 'ar-card-title', currentCard.title), make('span', 'ar-chip', currentCard.kind));
    if (revealedCardId !== currentCard.unitId) button(item, '揭晓知识单元内容', () => { revealedCardId = currentCard.unitId; render(parent.parentElement, signal); });
    else {
      const body = make('div', 'ar-markdown ar-card-content'); item.append(body); mountMarkdown(body, maskedStatement(currentCard), signal);
      if (currentCard.questions?.length) { const notes = make('section', 'ar-card-questions'); notes.append(make('strong', null, '我的提问')); currentCard.questions.forEach(note => notes.append(make('div', null, note.text))); item.append(notes); }
      const rating = make('div', 'ar-rating'); rating.append(make('span', 'ar-label', '熟悉程度')); const track = make('div', 'ar-rating-track'), rail = make('div', 'ar-rating-rail'), fill = make('div', 'ar-rating-fill'); fill.style.width = (selectedRating * 20) + '%'; rail.append(fill); const progress = make('div', 'ar-rating-progress');
      for (let value = 1; value <= 5; value++) { const step = make('button', 'ar-rating-step' + (selectedRating === value ? ' is-current' : ''), String(value)); step.type = 'button'; step.title = ['完全想不起', '不太会', '有些模糊', '基本掌握', '非常熟悉'][value - 1]; step.setAttribute('aria-pressed', String(selectedRating === value)); on(step, 'click', () => { selectedRating = value; render(parent.parentElement, signal); }, signal); progress.append(step); }
      const labels = make('div', 'ar-rating-labels'); labels.append(make('span', null, '完全想不起'), make('span', null, '有些模糊'), make('span', null, '非常熟悉')); track.append(rail, progress); rating.append(track, labels); item.append(rating);
      button(item, selectedRating ? '提交自评：' + selectedRating + '/5' : '先选择熟悉程度', async () => {
        const value = selectedRating; await call('record-card-rating', { unitId: currentCard.unitId, runId: currentCard.runId, version: currentCard.version, rating: value, requestId: uid() });
        currentCard = null; revealedCardId = null; ratingCardId = ''; selectedRating = 0; await refresh();
        const next = await call('next-review', { runId: currentRunId, rootIds: reviewRootId ? [reviewRootId] : [], branchIds: [...reviewBranchIds] }); currentCard = next.card || null; currentRunId = next.done ? null : next.runId; await refresh(); render(parent.parentElement, signal);
      }, signal, { disabled: selectedRating === 0 });
      button(item, '跳过，按 5 分安排', async () => { await call('record-card-rating', { unitId: currentCard.unitId, runId: currentCard.runId, version: currentCard.version, rating: 5, skip: true, requestId: uid() }); currentCard = null; revealedCardId = null; ratingCardId = ''; selectedRating = 0; await refresh(); const next = await call('next-review', { runId: currentRunId, rootIds: reviewRootId ? [reviewRootId] : [], branchIds: [...reviewBranchIds] }); currentCard = next.card || null; currentRunId = next.done ? null : next.runId; await refresh(); render(parent.parentElement, signal); }, signal, { secondary: true });
    }
    const sources = make('div', 'ar-sources'); sources.append(make('span', 'ar-muted', '来源')); (currentCard.sourceRefs || []).forEach(source => button(sources, (source.branchPath ? '分支 ' + source.branchPath + ' · ' : '') + source.sourceTitle, () => openSource(source.sessionId), signal, { secondary: true })); item.append(sources); parent.append(item);
  }
  function examForm(parent, state, signal) {
    const card = section('创建考试', '选择知识范围和命题要求。考试题会冻结创建时的知识版本，期间新增对话不会改变正在进行的试卷。');
    const form = make('div', 'ar-form'), roots = rootsOf(state), branchRows = [];
    const rootBox = make('div', 'ar-checks'); rootBox.append(make('div', 'ar-label', '涉及对话树')); roots.forEach(root => { const label = make('label', 'ar-check'), node = make('input'); node.type = 'checkbox'; node.value = root.id; node.checked = true; label.append(node, make('span', null, root.title)); rootBox.append(label); }); form.append(rootBox);
    const branchBox = make('div', 'ar-checks'); branchBox.append(make('div', 'ar-label', '可选分支范围（不选表示整棵树）')); state.sources.filter(source => source.branchPath).forEach(source => { const label = make('label', 'ar-check'), node = make('input'); node.type = 'checkbox'; node.value = source.id; node.dataset.rootId = source.rootId; label.append(node, make('span', null, sourceLabel(source))); branchRows.push(label); branchBox.append(label); }); form.append(branchBox);
    const syncBranches = () => { const selected = new Set([...rootBox.querySelectorAll('input:checked')].map(node => node.value)); branchRows.forEach(row => { const node = row.querySelector('input'); row.hidden = !selected.has(node.dataset.rootId); if (row.hidden) node.checked = false; }); };
    on(rootBox, 'change', syncBranches, signal); syncBranches();
    const count = input(form, '题目数量', state.settings.examDefaults.count, 'number', signal); count.min = '1'; count.max = '100';
    const breadth = selectField(form, '综合广度', [['single-unit', '单知识单元'], ['within-tree', '树内综合'], ['cross-tree', '跨树综合']], state.settings.examDefaults.breadth, signal);
    const depth = selectField(form, '知识深度', [['recall', '回忆'], ['understand', '理解'], ['transfer', '迁移'], ['reasoning', '多步推理']], state.settings.examDefaults.depth, signal);
    const scenario = selectField(form, '场景难度', [['low', '低'], ['medium', '中'], ['high', '高']], state.settings.examDefaults.scenarioDifficulty, signal);
    const notes = input(form, '命题备注（自然语言）', '', 'textarea', signal);
    const weak = checkboxField(form, '覆盖薄弱点', state.settings.examDefaults.includeWeaknesses, signal), mastered = checkboxField(form, '包含已掌握内容', state.settings.examDefaults.includeMastered, signal), cross = checkboxField(form, '要求每道题跨树综合', state.settings.examDefaults.requireCrossTree, signal);
    button(form, '生成考试', async () => { const rootIds = [...rootBox.querySelectorAll('input:checked')].map(node => node.value); const branchIds = [...branchBox.querySelectorAll('input:checked')].map(node => node.value); const result = await call('create-exam', { requestId: uid(), rootIds, branchIds, count: Number(count.value), breadth: breadth.value, depth: depth.value, scenarioDifficulty: scenario.value, includeWeaknesses: weak.checked, includeMastered: mastered.checked, requireCrossTree: cross.checked, notes: notes.value }); currentExam = { id: result.examId }; await refresh(); await loadExam(result.examId); render(parent.parentElement, signal); });
    card.append(form); parent.append(card);
  }
  function selectField(parent, label, options, value, signal) { const wrap = make('label', 'ar-field'), title = make('span', 'ar-label', label), node = make('select', 'ar-input'); options.forEach(pair => { const option = make('option', null, pair[1]); option.value = pair[0]; option.selected = pair[0] === value; node.append(option); }); wrap.append(title, node); parent.append(wrap); return node; }
  function checkboxField(parent, label, checked, signal) { const node = make('input'); node.type = 'checkbox'; node.checked = checked; const wrap = make('label', 'ar-check'); wrap.append(node, make('span', null, label)); parent.append(wrap); return node; }
  async function loadExam(id) { currentExam = await call('get-exam', { examId: id }); examIndex = Math.min(examIndex, Math.max(0, currentExam.questions.length - 1)); }
  function renderExam(parent, state, signal) {
    const create = make('div', 'ar-exam-list'); state.exams.forEach(exam => { const row = make('button', 'ar-exam-row', exam.title + ' · ' + exam.status + ' · ' + (exam.summary?.answered || 0) + '/' + (exam.summary?.total || 0)); row.type = 'button'; on(row, 'click', async () => { await loadExam(exam.id); render(parent, signal); }, signal); create.append(row); });
    if (create.childNodes.length) { const card = section('已有考试', '考试跳过题不会计入成绩，也不会生成掌握度证据。'); card.append(create); parent.append(card); }
    if (!currentExam) examForm(parent, state, signal);
    if (currentExam) {
      const title = section(currentExam.title, currentExam.blueprintSummary || (currentExam.status === 'failed' ? '命题失败' : '命题准备中…'));
      if (currentExam.blueprintSummary) { const subtitle = title.querySelector('.ar-card-heading > p'); if (subtitle) { subtitle.remove(); const heading = title.querySelector('.ar-card-heading'); if (heading) mountMarkdown(heading, currentExam.blueprintSummary, signal); } }
      title.append(make('p', 'ar-muted', '配置：' + currentExam.config.count + ' 题 · ' + currentExam.config.breadth + ' · ' + currentExam.config.depth + ' · 场景 ' + currentExam.config.scenarioDifficulty));
      parent.append(title);
      if (currentExam.status === 'failed') {
        title.append(make('p', 'ar-error', currentExam.error || '命题任务失败。'));
        const recovery = make('div', 'ar-actions');
        const task = state.tasks.find(item => item.id === currentExam.taskId);
        if (task?.status === 'failed') button(recovery, '重试命题', async () => { await call('retry-task', { taskId: task.id }); await refresh(); await loadExam(currentExam.id); render(parent, signal); });
        button(recovery, '重新创建考试', () => { currentExam = null; examIndex = 0; render(parent, signal); }, signal, { secondary: true });
        parent.append(recovery);
        return;
      }
      if (currentExam.status === 'generating') { parent.append(make('p', 'ar-muted', '模型正在根据所选范围、历史掌握和备注组织试卷…')); return; }
      const q = currentExam.questions?.[examIndex]; renderQuestion(parent, q, 'exam', signal);
      const nav = make('div', 'ar-actions');
      if (examIndex > 0) button(nav, '上一题', () => { examIndex--; render(parent, signal); }, signal, { secondary: true });
      if (examIndex + 1 < (currentExam.questions?.length || 0)) button(nav, '下一题', () => { examIndex++; render(parent, signal); }, signal, { secondary: true });
      if (currentExam.status === 'active') button(nav, '交卷', async () => { currentExam = await call('finish-exam', { examId: currentExam.id }); await refresh(); render(parent, signal); });
      if (currentExam.status === 'finished') {
        nav.append(make('span', 'ar-good', '考试已结束，得分：' + pct(currentExam.summary?.score)));
        const summary = make('div', 'ar-exam-summary');
        summary.append(make('p', 'ar-muted', '已答 ' + currentExam.summary.answered + ' 题 · 跳过 ' + currentExam.summary.skipped + ' 题（不计分）'));
        currentExam.summary.roots.forEach(item => { const source = snapshot.sources.find(s => s.id === item.id); summary.append(make('p', null, (source?.title || item.id) + '：' + (item.answered ? pct(item.score) : '无有效答题'))); });
        currentExam.summary.units.forEach(item => summary.append(make('p', null, item.title + '：下次复习 ' + formatDue(item.due))));
        title.append(summary);
        button(nav, '创建另一场考试', () => { currentExam = null; examIndex = 0; render(parent, signal); }, signal, { secondary: true });
      }
      parent.append(nav);
    }
  }
  function renderContent(parent, state, signal) {
    const card = section('学习内容', '知识单元通过证据集合追溯到会话、分支和跨树综合来源。');
    const roots = rootsOf(state), filters = make('div', 'ar-content-filters');
    const rootSelect = make('select', 'ar-input'), allRoots = make('option', null, '所有对话树'); allRoots.value = ''; rootSelect.append(allRoots);
    roots.forEach(root => { const option = make('option', null, root.title); option.value = root.id; option.selected = root.id === contentRootId; rootSelect.append(option); });
    const branchSelect = make('select', 'ar-input'), allBranches = make('option', null, '整棵树 / 所有分支'); allBranches.value = ''; branchSelect.append(allBranches);
    const branches = state.sources.filter(source => source.branchPath && (!contentRootId || source.rootId === contentRootId));
    branches.forEach(source => { const option = make('option', null, sourceLabel(source)); option.value = source.id; option.selected = source.id === contentBranchId; branchSelect.append(option); });
    if (contentBranchId && !branches.some(source => source.id === contentBranchId)) contentBranchId = '';
    branchSelect.value = contentBranchId;
    filters.append(make('span', 'ar-label', '查看范围'), rootSelect, branchSelect); card.append(filters);
    on(rootSelect, 'change', () => { contentRootId = rootSelect.value; contentBranchId = ''; render(parent.parentElement, signal); }, signal);
    on(branchSelect, 'change', () => { contentBranchId = branchSelect.value; render(parent.parentElement, signal); }, signal);
    const visibleUnits = state.units.map(unit => ({ unit, evidence: (unit.evidence || []).filter(evidence => !evidence.missing && !evidence.stale && (!contentRootId || evidence.rootId === contentRootId) && (!contentBranchId || evidence.sessionId === contentBranchId)) })).filter(item => item.evidence.length);
    visibleUnits.forEach(({ unit, evidence }) => {
      const item = make('article', 'ar-unit' + (unit.id === contentFocusUnitId ? ' is-focused' : '')); item.dataset.unitId = unit.id; const heading = make('div', 'ar-unit-heading');
      const title = make('h3', null, unit.title + (unit.kind === 'synthesis' ? ' · 跨内容综合' : ''));
      heading.append(title, make('span', 'ar-chip', '掌握：' + pct(unit.mastery?.score)));
      item.append(heading); const statement = make('div', 'ar-markdown ar-selectable-unit'); item.append(statement); mountMarkdown(statement, unit.statement, signal);
      const rememberSelection = () => { const quote = window.getSelection()?.toString().trim(); if (quote) selectedCardText = { unitId: unit.id, quote }; };
      on(statement, 'mouseup', rememberSelection, signal); on(statement, 'keyup', rememberSelection, signal);
      item.append(make('p', 'ar-muted', '版本 v' + (unit.version || 1) + ' · 更新于 ' + formatDate(unit.updatedAt) + ' · 难度 ' + pct(unit.difficulty) + ' · 重要性 ' + pct(unit.importance) + ' · 下次复习 ' + formatDue(unit.mastery?.due)));
      item.append(make('p', 'ar-muted', '理解阻涩度 ' + pct(unit.learnerFriction) + ' · 最近自评 ' + (unit.mastery?.lastRating ? unit.mastery.lastRating + '/5' : '暂无')));
      const notes = state.cardNotes?.[unit.id] || { highlights: [], questions: [] };
      const annotation = make('section', 'ar-card-annotation'); annotation.append(make('strong', null, '仅保存在此插件本地的卡片批注'));
      const selectActions = make('div', 'ar-actions');
      button(selectActions, '把选中文字设为复习遮挡', async () => {
        const quote = selectedCardText?.unitId === unit.id ? selectedCardText.quote : window.getSelection()?.toString().trim();
        if (!quote) { showError('请先在知识单元正文中选中一段文字。'); return; }
        const index = unit.statement.indexOf(quote);
        if (index < 0) { showError('选中内容与知识单元原文不完全一致，请选取纯文本片段后重试。'); return; }
        await call('add-card-highlight', { unitId: unit.id, quote, before: unit.statement.slice(Math.max(0, index - 80), index), after: unit.statement.slice(index + quote.length, index + quote.length + 80) }); selectedCardText = null; await refresh(); render(parent.parentElement, signal);
      }, signal, { secondary: true });
      const questionDraft = input(annotation, '添加一个只自己可见的提问', '', 'textarea', signal);
      button(annotation, '保存提问', async () => { if (!questionDraft.value.trim()) { showError('请先填写提问。'); return; } await call('save-card-question', { unitId: unit.id, text: questionDraft.value }); await refresh(); render(parent.parentElement, signal); }, signal, { secondary: true });
      if (notes.highlights?.length) { const list = make('div', 'ar-card-note-list'); list.append(make('span', 'ar-label', '复习时会遮挡')); notes.highlights.forEach(highlight => { const row = make('div', 'ar-card-note-row'); row.append(make('span', null, highlight.quote)); button(row, '撤销划线', async () => { await call('remove-card-highlight', { unitId: unit.id, highlightId: highlight.id }); await refresh(); render(parent.parentElement, signal); }, signal, { secondary: true }); list.append(row); }); annotation.append(list); }
      if (notes.questions?.length) { const list = make('div', 'ar-card-note-list'); list.append(make('span', 'ar-label', '我的提问（模型不可见）')); notes.questions.forEach(note => { const row = make('div', 'ar-card-note-row'), editor = input(row, '编辑提问', note.text, 'textarea', signal); button(row, '保存修改', async () => { await call('save-card-question', { unitId: unit.id, questionId: note.id, text: editor.value }); await refresh(); render(parent.parentElement, signal); }, signal, { secondary: true }); button(row, '删除', async () => { await call('delete-card-question', { unitId: unit.id, questionId: note.id }); await refresh(); render(parent.parentElement, signal); }, signal, { secondary: true }); list.append(row); }); annotation.append(list); }
      annotation.prepend(selectActions); item.append(annotation);
      sourceLinks(item, evidence, signal); parent.append(item); if (unit.id === contentFocusUnitId) item.scrollIntoView({ block: 'center', behavior: 'smooth' });
    });
    if (!visibleUnits.length) card.append(make('p', 'ar-muted', state.units.length ? '这个范围内还没有可显示的知识单元。' : '还没有知识单元。请在对话列表中右键选择“同步以供复习”来整理学习内容。'));
    if (contentNotice) card.append(make('p', 'ar-muted ar-outline-notice', contentNotice));
    parent.append(card);
  }
  function renderHistory(parent, state, signal) { const card = section('历史记录', '考试有效答题和复习答题都会保留在这里；考试跳过题不会出现。'); state.history.slice(0, 50).forEach(record => { const item = make('article', 'ar-history'), result = record.grade?.result || '未知'; item.append(make('h3', null, (result === 'correct' ? '答对' : result === 'partial' ? '部分正确' : '答错') + ' · ' + formatDate(record.at))); const question = make('div', 'ar-markdown'); item.append(question); mountMarkdown(question, record.question, signal); item.append(make('p', 'ar-muted', record.kind === 'exam' ? '考试' : '复习')); if (record.userReason) { const reason = make('div', 'ar-markdown'); item.append(reason); mountMarkdown(reason, '错因：' + record.userReason, signal); } parent.append(item); }); if (!state.history.length) parent.append(make('p', 'ar-muted', '还没有答题记录。')); }
  function renderSettings(parent, state, signal) {
    const card = section('设置', '知识卡复习间隔完全由本地规则计算。考试由模型批改后映射到五档，再使用同一套规则。');
    const form = make('div', 'ar-form');
    const focus = input(form, '全局复习侧重点', state.settings.focusNote, 'textarea', signal);
    const limit = input(form, '每轮知识单元卡片数', state.settings.reviewLimit, 'number', signal);
    limit.min = '1'; limit.max = '100';
    const schedule = state.settings.schedule;
    form.append(make('div', 'ar-label', '本地复习间隔规则'));
    const newHours = input(form, '新知识首次复习间隔（小时）', schedule.newUnitHours, 'number', signal); newHours.min = '1'; newHours.max = '8760';
    const ratingInputs = schedule.ratingHours.map((hours, index) => { const field = input(form, '自评 ' + (index + 1) + ' 分基础间隔（小时）', hours, 'number', signal); field.min = '1'; field.max = '8760'; return field; });
    const importanceWeight = input(form, '重要性权重', schedule.importanceWeight, 'number', signal); importanceWeight.min = '0'; importanceWeight.max = '1'; importanceWeight.step = '0.05';
    const difficultyWeight = input(form, '内容难度权重', schedule.difficultyWeight, 'number', signal); difficultyWeight.min = '0'; difficultyWeight.max = '1'; difficultyWeight.step = '0.05';
    const frictionWeight = input(form, '理解波折权重', schedule.frictionWeight, 'number', signal); frictionWeight.min = '0'; frictionWeight.max = '1'; frictionWeight.step = '0.05';
    const maxDays = input(form, '最长复习间隔（天）', schedule.maxIntervalDays, 'number', signal); maxDays.min = '1'; maxDays.max = '3650';
    form.append(make('p', 'ar-muted', '3–5 分会取对应基础间隔与上次间隔增长结果中的较大值；增长倍数固定为 1.2、1.6、2.3。难度、重要性和学习时的理解阻涩会一起调整间隔。'));
    const examDefaults = state.settings.examDefaults;
    form.append(make('div', 'ar-label', '考试默认设置'));
    const examCount = input(form, '默认考试题量', examDefaults.count, 'number', signal); examCount.min = '1'; examCount.max = '100';
    const examBreadth = selectField(form, '默认综合广度', [['single-unit', '单知识单元'], ['within-tree', '树内综合'], ['cross-tree', '跨树综合']], examDefaults.breadth, signal);
    const examDepth = selectField(form, '默认知识深度', [['recall', '回忆'], ['understand', '理解'], ['transfer', '迁移'], ['reasoning', '多步推理']], examDefaults.depth, signal);
    const examScenario = selectField(form, '默认场景难度', [['low', '低'], ['medium', '中'], ['high', '高']], examDefaults.scenarioDifficulty, signal);
    const examWeak = checkboxField(form, '默认覆盖薄弱点', examDefaults.includeWeaknesses, signal);
    const examMastered = checkboxField(form, '默认包含已掌握内容', examDefaults.includeMastered, signal);
    const examCross = checkboxField(form, '默认要求每道题跨树综合', examDefaults.requireCrossTree, signal);
    const catalogBox = make('div', 'ar-model-box');
    catalogBox.append(make('span', 'ar-label', '考试命题与批改模型'));
    const model = make('select', 'ar-input'), thinking = make('select', 'ar-input');
    const thinkingWrap = make('label', 'ar-field');
    thinkingWrap.append(make('span', 'ar-label', '思考强度'), thinking);
    catalogBox.append(model, thinkingWrap, make('span', 'ar-muted', '未设置单独模型时，使用主力模型槽位。'));
    form.append(catalogBox);
    let catalogValue = null;
    function setThinking() {
      thinking.replaceChildren();
      const follow = make('option', null, '跟随模型默认'); follow.value = ''; thinking.append(follow);
      const selected = model.value === '@strong' ? catalogValue?.slots?.strong?.model : model.value ? JSON.parse(model.value) : catalogValue?.slots?.strong?.model;
      const entry = catalogValue?.models?.find(item => item.provider === selected?.provider && item.id === selected?.id);
      for (const level of entry?.supportedLevels || []) {
        const option = make('option', null, level); option.value = level; option.selected = level === state.settings.thinkingOverride; thinking.append(option);
      }
      follow.selected = !state.settings.thinkingOverride;
    }
    const strong = make('option', null, '跟随主力模型'); strong.value = '@strong'; model.append(strong);
    model.value = state.settings.modelOverride ? JSON.stringify(state.settings.modelOverride) : '@strong';
    on(model, 'change', setThinking, signal);
    call('get-catalog').then(catalog => {
      if (signal.aborted) return;
      catalogValue = catalog;
      for (const item of catalog.models || []) {
        const option = make('option', null, item.name + ' · ' + item.provider);
        option.value = JSON.stringify({ provider: item.provider, id: item.id }); model.append(option);
      }
      model.value = state.settings.modelOverride ? JSON.stringify(state.settings.modelOverride) : '@strong';
      setThinking();
    }).catch(error => showError(message(error)));
    button(form, '保存设置', async () => {
      const modelValue = model.value === '@strong' ? null : JSON.parse(model.value);
      await call('save-settings', { focusNote: focus.value, reviewLimit: Number(limit.value), schedule: { newUnitHours: Number(newHours.value), ratingHours: ratingInputs.map(field => Number(field.value)), importanceWeight: Number(importanceWeight.value), difficultyWeight: Number(difficultyWeight.value), frictionWeight: Number(frictionWeight.value), maxIntervalDays: Number(maxDays.value) }, modelOverride: modelValue, thinkingOverride: thinking.value || null, examDefaults: { count: Number(examCount.value), breadth: examBreadth.value, depth: examDepth.value, scenarioDifficulty: examScenario.value, includeWeaknesses: examWeak.checked, includeMastered: examMastered.checked, requireCrossTree: examCross.checked } });
      await refresh(); render(parent, signal);
    });
    card.append(form); parent.append(card);
  }
  function mountContainer(container) {
    let outerRoot = null;
    for (let node = container; node; node = node.parentElement) if (node.classList?.contains('ar-root')) outerRoot = node;
    return outerRoot?.parentElement || container;
  }
  function render(container, signal) {
    if (signal.aborted) return;
    container = renderTargets.get(signal) || mountContainer(container);
    container.replaceChildren();
    const root = make('div', 'ar-root');
    root.append(make('div', 'ar-header', '智能复习'));
    const error = make('p', 'ar-error');
    root.append(error);
    tabs(root, signal);
    const body = make('div', 'ar-body');
    root.append(body);
    container.append(root);
    if (snapshot?.error) error.textContent = snapshot.error;
    if (!snapshot) {
      body.append(make('p', 'ar-muted', '正在读取复习记录…'));
      void refresh().then(() => render(container, signal));
      return;
    }
    if (activeTab === 'review') renderReviewCards(body, snapshot, signal);
    else if (activeTab === 'exam') renderExam(body, snapshot, signal);
    else if (activeTab === 'content') renderContent(body, snapshot, signal);
    else if (activeTab === 'history') renderHistory(body, snapshot, signal);
    else renderSettings(body, snapshot, signal);
  }
  function mount(container, signal) {
    renderTargets.set(signal, container);
    const mounted = { signal, container }; mountedViews.add(mounted);
    render(container, signal);
    const stop = ctx.onNotification(event => { if ((!event.pluginId || event.pluginId === ctx.manifest.id) && event.topic === 'changed') void refresh().then(() => render(container, signal)); });
    const appStop = ctx.onAppEvent(event => { if (['turn-settled', 'chats-changed', 'record-changed'].includes(event.type)) void refresh().then(() => render(container, signal)); });
    const cleanup = () => { stop(); appStop(); renderTargets.delete(signal); mountedViews.delete(mounted); };
    signal.addEventListener('abort', cleanup, { once: true });
    return cleanup;
  }
  registrations.push(ctx.registerAction({
    id: 'sync-session', name: '同步以供复习',
    disabled: context => context.placement === 'session-context' && (syncBusy || !syncableSessionIds.has(context.sessionId)),
    run: async context => {
      if (context.placement !== 'session-context') return;
      await call('sync-content', { sessionId: context.sessionId });
      await refreshSyncAvailability();
      ctx.app.openView('adaptive-review');
    },
  }));
  registrations.push(ctx.placeAction({ id: 'sync-session-context', actionId: 'sync-session', location: 'session-context', sessions: ['teaching', 'practice'] }));
  registrations.push(ctx.registerAction({
    id: 'view-tree-outline', name: '查看脉络知识单元',
    run: async context => {
      if (context.placement !== 'session-context' || !context.sessionId) return;
      const result = await call('get-tree-outline', { sessionId: context.sessionId });
      contentRootId = result.rootId; contentBranchId = ''; contentFocusUnitId = result.unit?.id || '';
      contentNotice = result.unit ? '' : '这棵树还没有脉络知识单元。请在任一有待同步变更的会话节点上右键，先执行“同步以供复习”；脉络单元会在该批次的综合分析中创建或更新。';
      activeTab = 'content'; ctx.app.openView('adaptive-review');
    },
  }));
  registrations.push(ctx.placeAction({ id: 'view-tree-outline-context', actionId: 'view-tree-outline', location: 'session-context', sessions: ['teaching', 'practice'] }));
  const stopAppEvents = ctx.onAppEvent(event => {
    if (['turn-settled', 'chats-changed', 'record-changed'].includes(event.type)) void refreshSyncAvailability();
  });
  const stopNotifications = ctx.onNotification(event => {
    if (event.topic !== 'changed' || !snapshot) return;
    void refresh().then(() => { for (const mount of mountedViews) if (!mount.signal.aborted) render(mount.container, mount.signal); });
  });
  ctx.cleanup(() => { stopAppEvents(); stopNotifications(); });
  void refreshSyncAvailability();
  registrations.push(ctx.registerView({ id: 'adaptive-review', name: '智能复习', mount }));
  registrations.push(ctx.registerAction({ id: 'open', name: '智能复习', icon: rootIcon, run: () => ctx.app.openView('adaptive-review') }));
  registrations.push(ctx.placeAction({ id: 'open-sidebar', actionId: 'open', location: 'sidebar' }));
  const dispose = () => { for (const unregister of registrations.splice(0).reverse()) unregister(); };
  ctx.cleanup(dispose); return dispose;
}
