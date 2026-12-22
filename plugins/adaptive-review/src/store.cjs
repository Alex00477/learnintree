'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { DEFAULT_SCHEDULE } = require('./schedule.cjs');
function atomicWrite(file, content) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  let fd;
  try {
    fd = fs.openSync(temporary, 'wx', 0o600);
    fs.writeFileSync(fd, content, 'utf8'); fs.fsyncSync(fd); fs.closeSync(fd); fd = undefined;
    fs.renameSync(temporary, file);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    try { fs.unlinkSync(temporary); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
}
const defaults = () => ({
  retention: 0.9, reviewLimit: 20, focusNote: '', modelOverride: null, thinkingOverride: null, schedule: structuredClone(DEFAULT_SCHEDULE),
  examDefaults: { count: 8, breadth: 'within-tree', depth: 'transfer', scenarioDifficulty: 'medium', includeWeaknesses: true, includeMastered: true, requireCrossTree: false },
});
function initialState() {
  return { version: 1, revision: 0, settings: defaults(), sources: {}, annotations: {}, cardNotes: {}, knowledgeUnits: {}, questions: {}, reviews: [], reviewRuns: {}, exams: {}, tasks: [], sync: { status: 'idle', lastRunAt: null, lastError: null, pending: false, batch: null } };
}
function migrate(s) {
  if (!s || typeof s !== 'object' || Array.isArray(s) || s.version !== 1) throw new Error('不支持或无效的智能复习数据版本，原数据未更改。');
  const before = JSON.stringify(s), empty = initialState();
  for (const key of Object.keys(empty)) s[key] ??= empty[key];
  s.settings = { ...defaults(), ...s.settings, schedule: { ...DEFAULT_SCHEDULE, ...s.settings.schedule, ratingHours: Array.isArray(s.settings.schedule?.ratingHours) ? s.settings.schedule.ratingHours : [...DEFAULT_SCHEDULE.ratingHours] }, examDefaults: { ...defaults().examDefaults, ...s.settings.examDefaults } };
  s.sync = { ...empty.sync, ...s.sync };
  s.annotations = s.annotations && typeof s.annotations === 'object' && !Array.isArray(s.annotations) ? s.annotations : {};
  s.cardNotes = s.cardNotes && typeof s.cardNotes === 'object' && !Array.isArray(s.cardNotes) ? s.cardNotes : {};
  for (const unit of Object.values(s.knowledgeUnits)) {
    unit.evidence ??= []; unit.derivedFrom ??= []; unit.tags ??= []; unit.history ??= []; unit.versions ??= [];
    unit.status ??= 'active'; unit.version ??= 1;
    unit.learnerFriction ??= 0;
    unit.mastery ??= { score: null, due: 0, reps: 0, lapses: 0, lastReviewedAt: null };
  }
  for (const review of s.reviews) review.reasonHistory ??= [];
  for (const run of Object.values(s.reviewRuns)) {
    run.unitIds ??= (run.questionIds || []).map(id => s.questions[id]?.targetId).filter(Boolean);
    run.activeUnitId ??= null;
  }
  if (!Number.isSafeInteger(s.revision)) s.revision = 0;
  return before !== JSON.stringify(s);
}
function openStore(directory) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, 'adaptive-review.json');
  let state;
  try { state = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
  catch (e) { if (e.code !== 'ENOENT') throw new Error(`无法读取智能复习记录：${e.message}`); state = initialState(); atomicWrite(file, JSON.stringify(state)); }
  if (migrate(state)) { state.revision++; atomicWrite(file, JSON.stringify(state)); }
  return {
    get: () => state,
    change(update) {
      const next = structuredClone(state), result = update(next);
      next.revision++; atomicWrite(file, JSON.stringify(next)); state = next; return result;
    },
  };
}
module.exports = { openStore, defaults, atomicWrite };
