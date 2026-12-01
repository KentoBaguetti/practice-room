## Function case encoding

For function cases, the input string encodes a JSON array with one value per parameter, in order. The output string encodes one JSON return value. Use 32-bit signed integers for `int` arguments and node values.

- A `TreeNode` argument is encoded in level order with `null` for a missing child. Skip child slots of null parents. Input `"[[1,null,2,3]]"` passes one tree with 2 as the right child of 1 and 3 as the left child of 2. The resulting nodes expose `val`, `left`, and `right`.
- A `ListNode` argument is encoded as an array of values in list order. The resulting nodes expose `val` and `next`. For both node types, use `null` or `[]` for an empty structure.
- A `GraphNode` argument is an object with `values` (integer labels), `adjacency` (a row of neighbor indices per vertex), and `root` (the starting index), or `null`. Use zero-based indices. Input `[{"values":[10,20],"adjacency":[[1],[0]],"root":0}]` represents two linked nodes. Each node exposes `val` and `neighbors`. Repeated references refer to the same node.
- A `Graph` argument is an object with only `adjacency`. Input `[{"adjacency":[[1],[0],[]]}]` represents a connected pair and an isolated vertex. Use one row per vertex. Encode each edge in the desired direction and add both directions for an undirected edge. Use `{"adjacency":[]}` for an empty graph.
- A `json` argument is encoded as its raw JSON value inside the argument array.
