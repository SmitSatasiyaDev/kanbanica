---
name: 'Card template lookup is one select before the create transaction'
description: 'createTask/createSubtask run one taskTemplate select (plus a field-name select only for enforced custom field requirements); queue-based test fixtures need an empty entry there'
metadata:
  type: project
  modified: 2026-12-05
---

applyCardTemplate (lib/services/card-template-service.ts) runs one select, right before db.transaction, for every actor. A second select (custom field names) runs only when an enforced template requires a custom field. Why: Ruling 19a of the 0.14.0 plan allows exactly this one extra select for web actors. How to apply: in a test that feeds createTask or createSubtask from a selectQueue, put an empty array entry after the outside ref lookup and before the lookup inside the transaction; a missing entry makes the next fixture row act as the template and tests pass or fail by accident (a unique-violation re-lookup test passed for the wrong reason). A test that counts db.select calls gains one. The web wrappers in app/actions/task.ts map a template refusal to a sentence through webCreateResult (lib/card-templates.ts).
