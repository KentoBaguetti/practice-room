## Class case encoding

Use this format only for a class-design draft. The `input` string encodes a JSON object with `constructorArgs` and `calls`. Constructor arguments are in declaration order. Each call has a declared `method` name and an `args` array in parameter order. Use an empty array for a constructor or method with no arguments. Use the function argument encoding for individual values, including node and graph arguments.

The `output` string encodes a JSON array with one result per method call in order. Use `null` for a method returning `void`. The constructor has no result slot.

Example input: `{"constructorArgs":[],"calls":[{"method":"push","args":[5]},{"method":"getMin","args":[]}]}`. Expected output: `[null,5]`.

If the source example lists operations and arguments in parallel arrays, move the first operation's arguments into `constructorArgs` and convert the remaining operations into `calls`. Discard only the constructor's output placeholder. Preserve every expected method result.
