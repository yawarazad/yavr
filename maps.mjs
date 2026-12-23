// Native maps use a persistent hash trie with 32 branches. An update copies
// only the short path to its entry. Blocks carry the number of the edit that
// made them, so a variable that alone holds its map can keep changing them.
export const mapRuntime = String.raw`
typedef struct YNode {
  const char *key;
  const void *value;
  // Different keys with the same complete hash.
  struct YNode *next;
  uint64_t hash, edit;
  int64_t slot;
  // The value, then the text of the key.
  max_align_t data[];
} YNode;
typedef union { struct YTrie *node; YNode *entry; } YSlot;
typedef struct YTrie {
  uint64_t edit;
  // Which of the 32 positions hold an entry, and which hold a smaller trie.
  uint32_t entries, nodes, room;
  YSlot at[];
} YTrie;
typedef struct { int64_t length; YTrie *root; int64_t next; } YMap;
static uint64_t map_edits;

// SipHash-1-3 with a random key. Input from strangers cannot aim for clashes.
static uint64_t hash_key[2];
static void hash_start(void) {
  FILE *file = fopen("/dev/urandom", "rb");
  if (!file || fread(hash_key, sizeof(hash_key), 1, file) != 1) {
    hash_key[0] = (uint64_t)(uintptr_t)&file ^ (uint64_t)(uintptr_t)malloc;
    hash_key[1] = (uint64_t)(uintptr_t)blocks * UINT64_C(0x9e3779b97f4a7c15);
  }
  if (file) fclose(file);
  hash_key[0] |= 1;
}
#define TURN(x, b) ((x) << (b) | (x) >> (64 - (b)))
#define SIP a += b; c += d; b = TURN(b, 13) ^ a; d = TURN(d, 16) ^ c; a = TURN(a, 32); \
  c += b; a += d; b = TURN(b, 17) ^ c; d = TURN(d, 21) ^ a; c = TURN(c, 32)
static uint64_t map_hash(const char *key, size_t size) {
  if (!hash_key[0]) hash_start();
  uint64_t a = hash_key[0] ^ UINT64_C(0x736f6d6570736575), b = hash_key[1] ^ UINT64_C(0x646f72616e646f6d);
  uint64_t c = hash_key[0] ^ UINT64_C(0x6c7967656e657261), d = hash_key[1] ^ UINT64_C(0x7465646279746573);
  uint64_t word;
  size_t left = size;
  for (; left >= 8; left -= 8, key += 8) {
    memcpy(&word, key, 8);
    d ^= word; SIP; a ^= word;
  }
  word = (uint64_t)size << 56;
  for (size_t i = 0; i < left; i++) word |= (uint64_t)(unsigned char)key[i] << (8 * i);
  d ^= word; SIP; a ^= word;
  c ^= 255; SIP; SIP; SIP;
  a ^= b ^ c ^ d;
#ifdef YAVR_WEAK_HASH
  a = (a & 3) << 62 | (a >> 8 & 1);
#endif
  return a;
}
static unsigned count_bits(uint32_t n) {
  n -= n >> 1 & 0x55555555;
  n = (n & 0x33333333) + (n >> 2 & 0x33333333);
  return ((n + (n >> 4)) & 0x0f0f0f0f) * 0x01010101 >> 24;
}
#define TRIE_BIT(hash, shift) (UINT32_C(1) << ((hash) >> (shift) & 31))
#define TRIE_AT(t, bit) count_bits(((t)->entries | (t)->nodes) & ((bit) - 1))

static void trace_nodes(const YTrie *t, YTrace trace_item) {
  if (!mark_block(t)) return;
  uint32_t all = t->entries | t->nodes;
  for (unsigned i = 0; all; all &= all - 1, i++) {
    if (t->nodes & (all & -all)) { trace_nodes(t->at[i].node, trace_item); continue; }
    for (const YNode *n = t->at[i].entry; n && mark_block(n); n = n->next)
      if (trace_item) trace_item(n->value);
  }
}
static const YNode *map_find(YMap map, const char *key) {
  if (!map.length) return NULL;
  uint64_t hash = map_hash(key, strlen(key));
  const YTrie *t = map.root;
  for (int shift = 0;; shift += 5) {
    uint32_t bit = TRIE_BIT(hash, shift);
    if (!((t->entries | t->nodes) & bit)) return NULL;
    YSlot item = t->at[TRIE_AT(t, bit)];
    if (t->nodes & bit) { t = item.node; continue; }
    const YNode *n = item.entry;
    while (n && (n->hash != hash || strcmp(n->key, key))) n = n->next;
    return n;
  }
}
static YNode *map_entry(const char *key, size_t length, uint64_t hash, const void *item,
                        size_t size, int64_t slot, uint64_t edit, int line) {
  YNode *n = allocate(sizeof(*n) + size + length + 1, line);
  char *data = (char *)n->data;
  memcpy(data, item, size);
  memcpy(data + size, key, length + 1);
  *n = (YNode){.key=data + size, .value=data, .hash=hash, .edit=edit, .slot=slot};
  return n;
}
static YNode *entry_edit(YNode *n, uint64_t edit, int line) {
  if (n->edit == edit) return n;
  size_t length = strlen(n->key), size = (size_t)(n->key - (const char *)n->value);
  YNode *copy = map_entry(n->key, length, n->hash, n->value, size, n->slot, edit, line);
  copy->next = n->next;
  return copy;
}
static YTrie *trie_edit(const YTrie *old, unsigned extra, uint64_t edit, int line) {
  unsigned used = old ? count_bits(old->entries | old->nodes) : 0, room = used + extra;
  int mine = old && old->edit == edit;
  if (mine && room <= old->room) return (YTrie *)old;
  if (mine) room = room > 16 ? 32 : room * 2;
  YTrie *t = allocate(sizeof(*t) + room * sizeof(*t->at), line);
  *t = (YTrie){.edit=edit, .room=room};
  if (old) {
    t->entries = old->entries;
    t->nodes = old->nodes;
    memcpy(t->at, old->at, used * sizeof(*t->at));
  }
  return t;
}
static SLOW YMap map_put(YMap map, const char *key, const void *item, size_t size, uint64_t edit, int line) {
  size_t length = strlen(key);
  uint64_t hash = map_hash(key, length);
  YTrie **link = &map.root;
  if (!map.root) map.root = trie_edit(NULL, 1, edit, line);
  for (int shift = 0;; shift += 5) {
    uint32_t bit = TRIE_BIT(hash, shift);
    int empty = !(((*link)->entries | (*link)->nodes) & bit);
    YTrie *t = *link = trie_edit(*link, (unsigned)empty, edit, line);
    unsigned at = TRIE_AT(t, bit);
    if (empty) {
      unsigned used = count_bits(t->entries | t->nodes);
      memmove(&t->at[at + 1], &t->at[at], (used - at) * sizeof(*t->at));
      t->at[at].entry = map_entry(key, length, hash, item, size, map.next++, edit, line);
      t->entries |= bit;
      map.length++;
      return map;
    }
    if (t->nodes & bit) { link = &t->at[at].node; continue; }
    YNode *found = t->at[at].entry;
    if (found->hash != hash) {
      // Two entries want this position. Tell them apart one level down.
      YTrie *below = trie_edit(NULL, 2, edit, line);
      below->entries = TRIE_BIT(found->hash, shift + 5);
      below->at[0].entry = found;
      t->at[at].node = below;
      t->entries ^= bit;
      t->nodes |= bit;
      link = &t->at[at].node;
      continue;
    }
    YNode **spot = &t->at[at].entry;
    while (*spot && strcmp((*spot)->key, key)) {
      *spot = entry_edit(*spot, edit, line);
      spot = &(*spot)->next;
    }
    if (!*spot) {
      *spot = map_entry(key, length, hash, item, size, map.next++, edit, line);
      map.length++;
    } else {
      *spot = entry_edit(*spot, edit, line);
      memcpy((*spot)->data, item, size);
    }
    return map;
  }
}
static YMap map_set(YMap map, const char *key, const void *item, size_t size, int line) {
  return map_put(map, key, item, size, ++map_edits, line);
}
static void trie_drop(YTrie **link, int shift, uint64_t hash, const char *key, uint64_t edit, int line) {
  YTrie *t = *link = trie_edit(*link, 0, edit, line);
  uint32_t bit = TRIE_BIT(hash, shift);
  unsigned at = TRIE_AT(t, bit), used = count_bits(t->entries | t->nodes);
  if (t->nodes & bit) {
    trie_drop(&t->at[at].node, shift + 5, hash, key, edit, line);
    // Every smaller trie holds at least two positions. Lift a lonely entry.
    const YTrie *below = t->at[at].node;
    if (!below->nodes && count_bits(below->entries) == 1) {
      t->at[at].entry = below->at[0].entry;
      t->nodes ^= bit;
      t->entries |= bit;
    }
    return;
  }
  YNode **spot = &t->at[at].entry;
  while (strcmp((*spot)->key, key)) {
    *spot = entry_edit(*spot, edit, line);
    spot = &(*spot)->next;
  }
  *spot = (*spot)->next;
  if (t->at[at].entry) return;
  memmove(&t->at[at], &t->at[at + 1], (used - at - 1) * sizeof(*t->at));
  t->entries ^= bit;
}
static SLOW YMap map_drop(YMap map, const char *key, uint64_t edit, int line) {
  if (!map_find(map, key)) return map;
  trie_drop(&map.root, 0, map_hash(key, strlen(key)), key, edit, line);
  map.length--;
  return map;
}
static YMap map_remove(YMap map, const char *key, int line) {
  return map_drop(map, key, ++map_edits, line);
}
// Slots follow first insertion, independent of the hashes.
static void map_collect(const YTrie *t, const YNode ***end) {
  uint32_t all = t->entries | t->nodes;
  for (unsigned i = 0; all; all &= all - 1, i++) {
    if (t->nodes & (all & -all)) map_collect(t->at[i].node, end);
    else for (const YNode *n = t->at[i].entry; n; n = n->next) *(*end)++ = n;
  }
}
static int slot_order(const void *left, const void *right) {
  int64_t a = (*(const YNode *const *)left)->slot, b = (*(const YNode *const *)right)->slot;
  return (a > b) - (a < b);
}
static void map_fill(YMap map, const YNode **items) {
  const YNode **end = items;
  map_collect(map.root, &end);
  // With few removals, put each entry at its slot and close the gaps.
  const YNode **sorted = map.next / 4 > map.length ? NULL : calloc((size_t)map.next, sizeof(*sorted));
  if (!sorted) {
    qsort(items, (size_t)map.length, sizeof(*items), slot_order);
    return;
  }
  for (int64_t i = 0; i < map.length; i++) sorted[items[i]->slot] = items[i];
  for (int64_t i = 0; i < map.next; i++) if (sorted[i]) *items++ = sorted[i];
  free(sorted);
}
static const YNode **map_order(YMap map, int line) {
  if (!map.length) return NULL;
  const YNode **items = allocate((size_t)map.length * sizeof(*items), line);
  map_fill(map, items);
  return items;
}
// Every entry in no useful order, for a comparison. The caller frees it.
static const YNode **map_all(YMap map, int line) {
  const YNode **items = malloc((size_t)map.length * sizeof(*items)), **end = items;
  if (!items) fault(line, "Allocation failed");
  map_collect(map.root, &end);
  return items;
}
`;
