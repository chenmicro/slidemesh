# Synthesized fixtures

`synthesized.ts` builds a license-free one-slide `.pptx` in memory. It contains a nested group with a
text frame, a linked image, a chart, relationships, a layout, and a passthrough core-properties part.
The test owns the bytes so the fixture stays readable and deterministic in source control.
