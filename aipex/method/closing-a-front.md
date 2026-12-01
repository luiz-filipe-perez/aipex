# Closing a front

**In one sentence:** a front ends as a draft PR to the integration branch, with open items in the PR body, and a review window declared before any merge.
**We do not open issues, and nothing leaves the machine without the PE's explicit authorization.**

These rules hold in both modes (full and prototype).

## The rules

| Rule | Detail |
|---|---|
| **No issues** | What stays open (pending work, known defects, debt) goes in the PR body. Issues opened at the end of a front tend to stay open forever; the PR body is read |
| **Open items in the PR body** | A short list: what, where, how much it matters |
| **Review window declared before the merge** | Tell the PE how long the PR stays open for review, and respect it. Merging minutes after opening is the same as having no review. |
| **Draft PR, integration branch** | Target the integration branch (for example `dev`), never `main`. Open it as a draft; the receiving team tests and merges |
| **Nothing leaves without authorization** | Default is a local commit: no push, no PR, no issue. The PE may lift this case by case. Authorization for one PR is not permission for the next |
| **No force-push** | Never. Never to `main`. Never credentials or environment files in a commit |
| **Real data stays** | Real customer or business data never goes into a PR, issue or attachment, even when publishing code is authorized. Design learning leaves; the real number does not |
| **Security findings** | Never in the repository, PR or issue. They go through a controlled channel |

## Steps

1. Confirm the gate for the change size and mode ran (`proportional-ceremony.md`, `prototype-mode.md`). A small change stops at `delivered`, with the PE's confirmation in the reason field.
2. Commit each slice as it closes. A process can die mid-run; committed slices survive, uncommitted ones do not.
3. Ask the PE for authorization to publish. Wait for the yes.
4. Open the draft PR to the integration branch. Put the open items and the review window in the body.
5. Tear down the worktree only when nothing is uncommitted or unpushed.
6. Do not merge. The receiving team does, inside the declared window.

## Checklist before saying "done"

- [ ] No issue was opened; open items are in the PR body.
- [ ] The review window was stated to the PE.
- [ ] Target is the integration branch, not `main`.
- [ ] Every delivery carries evidence; QA ran against the mode's target.
- [ ] Nothing real or secret is in the diff.
