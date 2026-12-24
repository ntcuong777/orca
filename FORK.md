# Changes this fork makes to Orca

Every line this fork adds to an upstream file stands between two comments:

```
// FORK(<name>) begin: <what it does, in one line>
// was: <the upstream line, when one was changed>
...
// FORK(<name>) end
```

List them all with `git grep -n 'FORK('`. New code lives in files of its own, which upstream does not have, so
only the marked places can conflict.

## When a merge from upstream conflicts

1. Take the upstream side of the file.
2. Put back each `FORK(...)` block of that file from the old version (`git show ORIG_HEAD:<file>`), or skip the
   change when upstream now does the same.
3. Compare each `was:` line with the new upstream line, and bring both up to date.
4. Run `pnpm check:changed` and `pnpm tc:web`.

`git config rerere.enabled true` makes git repeat a solution you gave once.

## plugin-panel-fill

A plugin panel can cover the workspace: a button in the right sidebar's header, remembered per panel.

| File                                                                            | Marked places                                                                     |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `src/renderer/src/components/right-sidebar/RightSidebar.tsx`                    | import, hook call, close button, fill button beside it, panel card, resize handle |
| `src/renderer/src/components/right-sidebar/layout/right-sidebar-panel-card.tsx` | the `fill` prop: argument, type, style                                            |

Own files: `plugin-panels/PluginPanelFillButton.tsx` and `plugin-panels/use-plugin-panel-fill.tsx` beside
`RightSidebar.tsx`, and `src/renderer/src/store/plugins/navigation/plugin-panel-fill.ts` with its test.

To drop it: remove the marked blocks, put back the `was:` lines, delete the own files.
