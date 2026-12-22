'use strict';
const { createHash } = require('node:crypto');
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const usefulTools = new Set(['quiz', 'probe', 'ask_user_question', 'explain', 'recall', 'problem', 'conclude']);
function textBlocks(content, failed = new Set()) {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  return content.flatMap(block => {
    if (!block || typeof block !== 'object') return [];
    if (block.type === 'text' && typeof block.text === 'string') return [block.text];
    if (block.type !== 'toolCall' || failed.has(block.id)) return [];
    if (block.name === 'send_to_user' && typeof block.arguments?.message === 'string') return [block.arguments.message];
    if (usefulTools.has(block.name)) return [`[学习活动 ${block.name}]\n${JSON.stringify(block.arguments)}`];
    return [];
  }).join('\n\n').trim();
}
function learningMessages(record) {
  const failed = new Set();
  for (const m of record.messages) {
    if (m.role === 'toolResult' && m.toolName === 'send_to_user' && m.isError) failed.add(m.toolCallId);
    if (m.role === 'assistant' && ['error', 'aborted'].includes(m.stopReason)) for (const b of m.content ?? []) if (b.type === 'toolCall') failed.add(b.id);
  }
  return record.messages.flatMap(m => {
    if (!m.id || !['user', 'assistant', 'toolResult', 'custom'].includes(m.role)) return [];
    if (m.role === 'toolResult' && (!usefulTools.has(m.toolName) && !m.lhQuestionOccurrence || m.isError || m.details?.dismissed)) return [];
    if (m.role === 'custom' && !['question-thinking', 'reading-thinking', 'practice-thinking', 'practice-reading-thinking'].includes(m.customType)) return [];
    const text = textBlocks(m.content, failed);
    if (!text) return [];
    return [{ id: m.id, role: m.role, ...(m.toolName ? { toolName: m.toolName } : {}), text, at: m.timestamp ?? record.updatedAt, fingerprint: hash([m.role, text]) }];
  });
}
function paths(sessions) {
  const byId = new Map(sessions.map(s => [s.id, s])), children = new Map(), result = new Map();
  for (const s of sessions) if (s.branch) { const list = children.get(s.branch.parentChatId) ?? []; list.push(s); children.set(s.branch.parentChatId, list); }
  for (const list of children.values()) list.sort((a, b) => (a.branch.createdAt ?? a.createdAt).localeCompare(b.branch.createdAt ?? b.createdAt) || a.id.localeCompare(b.id));
  function visit(s, visiting = new Set()) {
    if (result.has(s.id)) return result.get(s.id);
    if (!s.branch || visiting.has(s.id)) return '';
    visiting.add(s.id);
    const parent = byId.get(s.branch.parentChatId), path = parent ? visit(parent, visiting) : '';
    const index = children.get(s.branch.parentChatId).findIndex(c => c.id === s.id) + 1;
    const value = path ? `${path}.${index}` : String(index); result.set(s.id, value); return value;
  }
  for (const s of sessions) visit(s);
  return result;
}
function inventory(ctx, old) {
  const listed = ctx.learning.listSessions(), branchPaths = paths(listed), snapshots = [], errors = [];
  // Roots first: a branch's copied prefix refers back to its original message,
  // instead of manufacturing multiple observations of the same learning event.
  const ordered = [...listed].sort((a, b) => (branchPaths.get(a.id)?.split('.').length ?? 0) - (branchPaths.get(b.id)?.split('.').length ?? 0) || a.createdAt.localeCompare(b.createdAt));
  const owners = new Map();
  for (const item of ordered) {
    if (item.busy || item.compacting) continue;
    try {
      const record = ctx.learning.getSession(item.id);
      if (!record) continue;
      const messages = learningMessages(record).map(m => {
        const identity = `${m.id}:${m.fingerprint}`;
        const source = owners.get(identity) ?? record.id;
        owners.set(identity, source);
        return { ...m, originSessionId: source };
      });
      const meta = { id: record.id, title: record.title, createdAt: record.createdAt, updatedAt: record.updatedAt, rootId: record.branch?.rootChatId ?? record.id, parentId: record.branch?.parentChatId ?? null, branchPath: branchPaths.get(record.id) ?? '', branchKind: record.branch?.kind ?? null };
      const fingerprint = hash([meta.title, meta.rootId, meta.parentId, meta.branchPath, messages.map(m => [m.id, m.fingerprint, m.originSessionId])]);
      snapshots.push({ ...old[record.id], ...meta, messages, fingerprint, missing: false, summary: old[record.id]?.summary ?? '', analyzedMessages: old[record.id]?.analyzedMessages ?? {}, analyzedFingerprint: old[record.id]?.analyzedFingerprint ?? null });
    } catch (e) { errors.push(`${item.title}: ${e.message}`); }
  }
  return { snapshots, ids: new Set(listed.map(s => s.id)), errors };
}
function chunksFor(sources, allowance = 14000) {
  const chunks = []; let current = [], size = 0;
  const flush = () => { if (current.length) chunks.push(current); current = []; size = 0; };
  for (const source of sources) {
    if (source.missing || source.fingerprint === source.analyzedFingerprint) continue;
    const changed = source.messages.filter(m => m.originSessionId === source.id && source.analyzedMessages[m.id] !== m.fingerprint);
    if (!changed.length) current.push({ sessionId: source.id, metadataChanged: true, summary: source.summary, removedMessageIds: Object.keys(source.analyzedMessages).filter(id => !source.messages.some(m => m.id === id)) });
    for (const m of changed) {
      const index = source.messages.findIndex(v => v.id === m.id);
      // Long messages are split without dropping text; IDs continue to identify
      // the original native message, while offsets describe the provided slice.
      let start = 0;
      while (start < m.text.length) {
        let end = Math.min(m.text.length, start + allowance);
        if (end < m.text.length && /[\uD800-\uDBFF]/.test(m.text[end - 1])) end--;
        const part = { sessionId: source.id, messageId: m.id, role: m.role, at: m.at, start, end, text: m.text.slice(start, end), ...(m.annotationType ? { annotationType: m.annotationType, replyMessageId: m.replyMessageId } : {}) };
        const bytes = JSON.stringify(part).length;
        if (size + bytes > allowance) flush();
        current.push(part); size += bytes; start = end;
      }
    }
  }
  flush(); return chunks;
}
module.exports = { hash, inventory, chunksFor };
