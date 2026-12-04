const topicAliases = new Map([
  ['array', 'Arrays'],
  ['arrays', 'Arrays'],
  ['graph', 'Graphs'],
  ['graphs', 'Graphs'],
  ['hash map', 'Hash maps'],
  ['hash maps', 'Hash maps'],
  ['hash table', 'Hash maps'],
  ['hash tables', 'Hash maps'],
  ['breadth-first search', 'Breadth-first search'],
  ['breadth first search', 'Breadth-first search'],
  ['bfs', 'Breadth-first search'],
  ['depth-first search', 'Depth-first search'],
  ['depth first search', 'Depth-first search'],
  ['dfs', 'Depth-first search'],
  ['binary tree', 'Binary trees'],
  ['binary trees', 'Binary trees'],
  ['stack', 'Stacks'],
  ['stacks', 'Stacks'],
  ['string', 'Strings'],
  ['strings', 'Strings'],
]);

function topicLabel(topic: string): string {
  const label = topic.normalize('NFC').trim().replace(/\s+/g, ' ');
  return topicAliases.get(label.toLowerCase()) ?? label;
}

export function topicKey(topic: string): string {
  return topicLabel(topic).toLowerCase();
}

export function normalizeTopics(topics: string[]): string[] {
  const unique = new Map<string, string>();
  for (const topic of topics) {
    const label = topicLabel(topic);
    const key = label.toLowerCase();
    if (key && !unique.has(key)) unique.set(key, label);
  }
  return [...unique.values()];
}

export function hasTopic(topics: string[], topic: string): boolean {
  const key = topicKey(topic);
  return topics.some((candidate) => topicKey(candidate) === key);
}
