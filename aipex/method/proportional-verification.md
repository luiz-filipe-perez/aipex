# Proportional verification

**In one sentence:** the PE judges the visual finish by looking; we run full checks only for what fails silently.
**If a defect shows up in a screenshot, it is the PE's. If it only shows up by clicking, scrolling or using the keyboard, it is the full check's.**

## The two halves

| Kind of adjustment | Examples | How to check |
|---|---|---|
| Visual finish | color, thickness, spacing, alignment, font, short text | Measure once, directly in the browser, with a single probe. No full ruler mid-round. The PE confirms on screen |
| Behavior, data, accessibility | opens, closes, focus, scroll lock, a number on screen, screen reader | Full checks. This fails silently and the PE cannot see it by looking |

## The rules

1. **Probe, not ruler.** For visual finish, open the browser, look at the touched spot, move on. Do not run the full suites mid-round for a color or spacing tweak.
2. **Run the full checks once, at the end, in parallel.** If there are several suites (for example one for rendering, one for real-engine behavior), they run together before publishing, never one after the other.
3. **A "before" count only when nobody has it.** If the coordinator already has the earlier number, it goes in the dispatch. The specialist does not re-measure it.
4. **Two tries, then stop.** After one good attempt, if one or two hard cases remain, deliver as is and name them. The PE decides whether to insist.
5. **Short report.** 8 to 15 lines, by the size of the round.
6. **Model and effort follow the risk.** Strongest model, high effort, only where an error is costly and silent. See `dispatch.md`.

## Why

In a finishing round (a tooltip, a bar thickness, alignment, button font) specialists ran the full suite before and after every change. Each cycle took 4 to 6 minutes and the delivery dragged, for pixels the PE would judge in one glance.

## Quick test

Would the defect appear in a screenshot? PE. Would it need an interaction? Full check.
