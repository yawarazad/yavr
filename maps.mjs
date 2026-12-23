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
typedef struct { int64_t length; YNode *root; } YMap;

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
                         int64_t *length, int line) {
  YNode *node = allocate(sizeof(*node), line);
  if (!old) {
    *node = (YNode){.key=key, .value=value, .slot=(*length)++, .height=1};
    return node;
  }
  *node = *old;
  int cmp = strcmp(key, old->key);
  if (!cmp) {
    node->value = value;
    return node;
  }
  int side = cmp > 0;
  YNode *child = map_insert(old->child[side], key, value, length, line);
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
  map.root = map_insert(map.root, key, copy, &map.length, line);
  return map;
}
// Slots follow first insertion, independent of the tree shape and key order.
static void map_collect(const YNode *node, const YNode **items) {
  if (!node) return;
  items[node->slot] = node;
  map_collect(node->child[0], items);
  map_collect(node->child[1], items);
}
static const YNode **map_order(YMap map, int line) {
  if (!map.length) return NULL;
  const YNode **items = allocate((size_t)map.length * sizeof(*items), line);
  map_collect(map.root, items);
  return items;
}
`;
