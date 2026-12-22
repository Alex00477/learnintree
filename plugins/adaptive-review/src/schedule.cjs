'use strict';

const DEFAULT_SCHEDULE = Object.freeze({
  newUnitHours: 24,
  ratingHours: [6, 12, 24, 48, 120],
  importanceWeight: 0.25,
  difficultyWeight: 0.35,
  frictionWeight: 0.40,
  maxIntervalDays: 180,
});
const GROWTH = Object.freeze([null, null, 1.2, 1.6, 2.3]);
const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value));

function validateSchedule(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('复习间隔设置无效。');
  if (!Number.isFinite(value.newUnitHours) || value.newUnitHours < 1 || value.newUnitHours > 8760) throw new Error('新知识首次复习间隔须为 1–8760 小时。');
  if (!Array.isArray(value.ratingHours) || value.ratingHours.length !== 5 || value.ratingHours.some(hours => !Number.isFinite(hours) || hours < 1 || hours > 8760)) throw new Error('五档基础间隔须分别为 1–8760 小时。');
  for (const key of ['importanceWeight', 'difficultyWeight', 'frictionWeight']) if (!Number.isFinite(value[key]) || value[key] < 0 || value[key] > 1) throw new Error('复习因子权重须为 0–1。');
  if (!Number.isFinite(value.maxIntervalDays) || value.maxIntervalDays < 1 || value.maxIntervalDays > 3650) throw new Error('最长复习间隔须为 1–3650 天。');
  return { newUnitHours: value.newUnitHours, ratingHours: value.ratingHours.map(Number), importanceWeight: value.importanceWeight, difficultyWeight: value.difficultyWeight, frictionWeight: value.frictionWeight, maxIntervalDays: value.maxIntervalDays };
}

function adjustment(unit, parameters) {
  const importance = clamp(Number(unit.importance) || 0, 0, 1);
  const difficulty = clamp(Number(unit.difficulty) || 0, 0, 1);
  const friction = clamp(Number(unit.learnerFriction) || 0, 0, 1);
  return clamp(1.25 - parameters.importanceWeight * importance - parameters.difficultyWeight * difficulty - parameters.frictionWeight * friction, 0.45, 1.25);
}

function intervalHours(unit, rating, previousHours, parameters) {
  if (!Number.isSafeInteger(rating) || rating < 1 || rating > 5) throw new Error('自评须为 1–5。');
  const factor = adjustment(unit, parameters);
  let raw;
  if (rating <= 2 || !Number.isFinite(previousHours) || previousHours <= 0) raw = parameters.ratingHours[rating - 1];
  else raw = Math.max(parameters.ratingHours[rating - 1], previousHours * GROWTH[rating - 1]);
  return Math.min(parameters.maxIntervalDays * 24, Math.max(1, raw * factor));
}

function newUnitIntervalHours(unit, parameters) {
  return Math.max(1, Math.min(parameters.maxIntervalDays * 24, parameters.newUnitHours * adjustment(unit, parameters)));
}
function newUnitDue(unit, now, parameters) {
  return now + newUnitIntervalHours(unit, parameters) * 3600000;
}
function nextDue(unit, rating, now, parameters) {
  const previousHours = unit.mastery?.lastIntervalHours;
  const hours = intervalHours(unit, rating, previousHours, parameters);
  return { due: now + hours * 3600000, intervalHours: hours };
}
function gradeToRating(assessment) {
  return clamp(Math.round(1 + 4 * (Number(assessment.masteryScore) || 0)), 1, 5);
}

module.exports = { DEFAULT_SCHEDULE, GROWTH, validateSchedule, adjustment, intervalHours, newUnitIntervalHours, newUnitDue, nextDue, gradeToRating };
