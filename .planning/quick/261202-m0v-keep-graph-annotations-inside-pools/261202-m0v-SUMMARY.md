---
quick_id: 261202-m0v
status: complete
commits: [b1da126]
---

# Keep graph annotations inside pools

Both graph planners use the same annotation frames for placement and routing. A process annotation keeps its structural frame. A collaboration annotation follows the only pool that originally contained it and owns an associated block. External and ambiguous annotations stay outside the pool frames.

The planner tries the anchor-relative offset and the nearest free position before reserving a strip below a horizontal frame or to the right of a vertical frame. It extends nested lanes along the process axis when required and stacks pools using their final dimensions. If placement fails, the preview identifies the annotation and leaves the diagram untouched.

Chromium verified one-step undo and redo, repeat-run stability, and preservation of the note's text, BPMN owner, and association endpoints through export and reopening.

## Verification

- Node.js 24.23.0 passed all 176 tests.
- The production build passed.
- The graph-layout Playwright spec passed 27 tests in the production build. Both mixed-orientation cases passed in the verification build.
- The route-quality check passed all 22 fingerprints. See [the route snapshot decision](DECISION.md) for the annotation-specific changes.

The attached approved plan was executed inline and recorded in the existing quick-task history.
