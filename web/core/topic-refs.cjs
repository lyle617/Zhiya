const taxonomy = require('./taxonomy.cjs');
const compatibility = require('./primary-topic-compatibility.json');
// Nodes whose entire record matched across the two vendored snapshots.
const compatibleIds = new Set(compatibility.unchangedPrimaryTopics);
// These nodes moved to a different chapter number. The topic, standard and criteria matched.
compatibleIds.add('cnm_p108');
compatibleIds.add('cnm_p130');
function supportedTopicRef(ref) {
  if (!ref || !taxonomy.graph.byId[ref.topicId]) return false;
  return ref.sourceVersion === taxonomy.version ||
    (taxonomy.version === compatibility.current && ref.sourceVersion === compatibility.previous && compatibleIds.has(ref.topicId));
}
function confirmedTopicRefs(refs) {
  return (refs || []).filter(ref => ref?.status === 'confirmed' && supportedTopicRef(ref));
}

function normalizeTopicRefs(value, { suggested = false } = {}) {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > 12) throw new Error('知识点关联数量无效');
  const seen = new Set();
  return value.map(ref => {
    if (!ref || typeof ref !== 'object') throw new Error('知识点关联无效');
    taxonomy.getTopic(ref.topicId);
    if (ref.sourceVersion && !supportedTopicRef(ref)) throw new Error('知识库版本不兼容，请重新核对关联');
    return {
      topicId: ref.topicId, sourceVersion: ref.sourceVersion || taxonomy.version,
      originalLabel: String(ref.originalLabel || '').trim().slice(0, 120),
      status: suggested || ref.status !== 'confirmed' ? 'suggested' : 'confirmed',
      ...(ref.method==='pi'?{method:'pi'}:{})
    };
  }).filter(ref => !seen.has(ref.topicId) && seen.add(ref.topicId));
}

module.exports = { normalizeTopicRefs, confirmedTopicRefs };
