# Fix Missing Records in a Paginated Export

A filter can remove every record from a page while later pages still contain matches.
For example, a feed with records `["a"]`, then `[]`, then `["b"]` should export
`["a", "b"]`. The page cursor controls traversal.

Fix `collect_records(fetch_page)` in `exports/collector.py`. Request the first page
with `None`. Continue with each opaque string cursor, including an empty string.
Stop when the next cursor is `None` or has already been requested. Include the
current page before stopping. Preserve record order and duplicates, leave the
pages unchanged and propagate any fetch error.

Run `python3 -m unittest discover -s tests -v`. The test feed rejects repeated
requests immediately so a cursor cycle will fail a test without hanging.
