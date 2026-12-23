// Native maps use a persistent AVL tree. Only the search path is copied
// on each update. Shared subtrees are visited once during collection.
export const mapRuntime = String.raw`
typedef struct YNode {
  const char *key;
  const void *value;
  struct YNode *child[2];
  int64_t slot;
  int height;
} YNode;
typedef struct { int64_t length; YNode *root; int64_t next; } YMap;

static void trace_nodes(const YNode *node, YTrace trace_item) {
  if (!mark_block(node)) return;
  trace_text(&node->key);
  if (mark_block(node->value) && trace_item) trace_item(node->value);
  trace_nodes(node->child[0], trace_item);
  trace_nodes(node->child[1], trace_item);
}
static const YNode *map_find(YMap map, const char *key) {
  const YNode *node = map.root;
  while (node) {
    int cmp = strcmp(key, node->key);
    if (!cmp) break;
    node = node->child[cmp > 0];
  }
  return node;
}
static int map_height(const YNode *node) {
  return node ? node->height : 0;
}
static void map_refresh(YNode *node) {
  int a = map_height(node->child[0]), b = map_height(node->child[1]);
  node->height = 1 + (a > b ? a : b);
}
// Both nodes participating in a rotation are on the newly copied path.
static YNode *map_rotate(YNode *node, int side) {
  YNode *pivot = node->child[side];
  node->child[side] = pivot->child[!side];
  pivot->child[!side] = node;
  map_refresh(node);
  map_refresh(pivot);
  return pivot;
}
static YNode *map_insert(const YNode *old, const char *key, const void *value,
                         YMap *map, int line) {
  YNode *node = allocate(sizeof(*node), line);
  if (!old) {
    *node = (YNode){.key=key, .value=value, .slot=map->next++, .height=1};
    map->length++;
    return node;
  }
  *node = *old;
  int cmp = strcmp(key, old->key);
  if (!cmp) {
    node->value = value;
    return node;
  }
  int side = cmp > 0;
  YNode *child = map_insert(old->child[side], key, value, map, line);
  node->child[side] = child;
  map_refresh(node);
  if (child->height <= map_height(node->child[!side]) + 1) return node;
  if (map_height(child->child[!side]) > map_height(child->child[side]))
    node->child[side] = map_rotate(child, !side);
  return map_rotate(node, side);
}
static YMap map_set(YMap map, const char *key, const void *item, size_t size, int line) {
  void *copy = allocate(size, line);
  memcpy(copy, item, size);
  map.root = map_insert(map.root, key, copy, &map, line);
  return map;
}
static YNode *map_copy(const YNode *node, int line) {
  YNode *copy = allocate(sizeof(*copy), line);
  *copy = *node;
  return copy;
}
// After a removal the taller side can be shared with an older map. Copy the
// nodes that a rotation changes.
static YNode *map_level(YNode *node, int line) {
  map_refresh(node);
  for (int side = 0; side < 2; side++) {
    if (map_height(node->child[side]) <= map_height(node->child[!side]) + 1) continue;
    YNode *child = node->child[side] = map_copy(node->child[side], line);
    if (map_height(child->child[!side]) > map_height(child->child[side])) {
      child->child[!side] = map_copy(child->child[!side], line);
      node->child[side] = map_rotate(child, !side);
    }
    return map_rotate(node, side);
  }
  return node;
}
static YNode *map_first(const YNode *old, const YNode **first, int line) {
  if (!old->child[0]) {
    *first = old;
    return old->child[1];
  }
  YNode *node = map_copy(old, line);
  node->child[0] = map_first(old->child[0], first, line);
  return map_level(node, line);
}
static YNode *map_delete(const YNode *old, const char *key, int line) {
  int cmp = strcmp(key, old->key);
  if (!cmp && !old->child[0]) return old->child[1];
  if (!cmp && !old->child[1]) return old->child[0];
  YNode *node = map_copy(old, line);
  if (cmp) node->child[cmp > 0] = map_delete(old->child[cmp > 0], key, line);
  else {
    const YNode *next;
    YNode *rest = map_first(old->child[1], &next, line);
    node->key = next->key;
    node->value = next->value;
    node->slot = next->slot;
    node->child[1] = rest;
  }
  return map_level(node, line);
}
static YMap map_remove(YMap map, const char *key, int line) {
  if (!map_find(map, key)) return map;
  map.root = map_delete(map.root, key, line);
  map.length--;
  return map;
}
// Slots follow first insertion, independent of the tree shape and key order.
static void map_collect(const YNode *node, const YNode ***end) {
  if (!node) return;
  *(*end)++ = node;
  map_collect(node->child[0], end);
  map_collect(node->child[1], end);
}
static int slot_order(const void *left, const void *right) {
  int64_t a = (*(const YNode *const *)left)->slot, b = (*(const YNode *const *)right)->slot;
  return (a > b) - (a < b);
}
static const YNode **map_order(YMap map, int line) {
  if (!map.length) return NULL;
  const YNode **items = allocate((size_t)map.length * sizeof(*items), line);
  const YNode **end = items;
  map_collect(map.root, &end);
  qsort(items, (size_t)map.length, sizeof(*items), slot_order);
  return items;
}
`;
