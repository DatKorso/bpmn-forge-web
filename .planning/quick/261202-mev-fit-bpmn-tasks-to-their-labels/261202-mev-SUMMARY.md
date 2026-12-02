---
quick_id: 261202-mev
status: complete
commits: [7c501d8]
---

# Fit BPMN tasks to their labels

Canvas and properties name edits share one automatic sizing command. The task properties panel uses a multiline name field and offers «Подогнать под текст». Four corner handles allow manual resizing within the text and minimum-size limits. The renderer reserves space for task type icons and lower markers.

The geometry planner moves affected figures and extends containers in the direction of growth. It preserves lane membership and boundary attachments and updates the routes affected by the new geometry. Undo and redo cover the label and geometry together. A failed geometry plan leaves the edited name in place and shows the reason in editor messages.

## Verification

- Node.js 24.23.0 passed all 181 tests.
- The production build passed with a bundle-size warning.
- Playwright passed 53 tests. Nine opt-in benchmark and mixed-orientation verification cases were skipped.
- Browser coverage includes SVG text fit, corner resizing, routing failure, horizontal and vertical lane growth, nested subprocesses, a neighboring pool, and export and reopen after undo and redo.

The approved attachment supplied the plan for inline implementation. The active roadmap is archived, so the task is recorded in the existing quick-task history.
