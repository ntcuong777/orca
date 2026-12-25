import React, { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { usePluginPanels } from '@/store/plugins/catalog/plugin-contribution-catalog'
import {
  evictHiddenPluginPanel,
  nextPluginPanelRetentionExpiry,
  NO_RETAINED_PLUGIN_PANELS,
  PLUGIN_PANEL_RETAIN_LIMIT,
  reconcilePluginPanelRetention,
  type PluginPanelRetention
} from './plugin-panel-retention'

// FORK(plugin-transient-panel) begin: promote the existing slot without detaching its guest
import { TransientPluginPanelSlot } from '../../plugins/transient-panel/TransientPluginPanelSlot'
import { useTransientPluginPanel } from '../../plugins/transient-panel/transient-plugin-panel'
// FORK(plugin-transient-panel) end

const PluginPanel = lazy(() => import('./PluginPanel'))

// Why monotonic: a wall clock stepped back would keep a hidden panel past its time-to-live.
const monotonicNow = (): number => performance.now()

type PluginPanelSlotProps = {
  tabKey: string
  visible: boolean
  onEvict: (tabKey: string) => void
}

function PluginPanelSlot({ tabKey, visible, onEvict }: PluginPanelSlotProps): React.JSX.Element {
  // FORK(plugin-transient-panel) begin
  const promoted = useTransientPluginPanel(
    (state) => state.panel?.host === 'sidebar' && state.panel.tabKey === tabKey
  )
  const slotVisible = visible || promoted
  // FORK(plugin-transient-panel) end
  const evict = useCallback(() => onEvict(tabKey), [onEvict, tabKey])
  return (
    // FORK(plugin-transient-panel) begin: the mounted guest stays inside the same dialog node
    // was: the local div handled sidebar visibility, focus and capture attributes
    <TransientPluginPanelSlot tabKey={tabKey} sidebarVisible={visible}>
      <Suspense fallback={null}>
        <PluginPanel tabKey={tabKey} visible={slotVisible} onEvict={evict} />
      </Suspense>
    </TransientPluginPanelSlot>
    // FORK(plugin-transient-panel) end
  )
}

/**
 * The shown plugin panel, plus hidden ones whose manifest set `whenHidden: "keep"`, each in its own
 * slot keyed by tab so one plugin's frame never serves another. Mounted outside the sidebar's
 * open/closed switch so closing the sidebar hides a kept panel instead of unmounting it.
 */
export function RetainedPluginPanels({
  shownTabKey,
  now = monotonicNow
}: {
  /** The plugin panel tab to show, or null while none is shown. */
  shownTabKey: string | null
  /** Monotonic milliseconds; injectable for tests. */
  now?: () => number
}): React.JSX.Element | null {
  const panels = usePluginPanels()
  const retainable = useMemo(() => {
    const keys = new Set<string>(
      PLUGIN_PANEL_RETAIN_LIMIT > 0
        ? panels.filter((panel) => panel.retainWhenHidden === true).map((panel) => panel.tabKey)
        : []
    )
    return (tabKey: string): boolean => keys.has(tabKey)
  }, [panels])
  const [retention, setRetention] = useState<PluginPanelRetention>(NO_RETAINED_PLUGIN_PANELS)
  // FORK(plugin-transient-panel) begin: expiry must not move the active guest
  const transient = useTransientPluginPanel((state) => state.panel)
  const promotedTab = transient?.host === 'sidebar' ? transient.tabKey : null
  // FORK(plugin-transient-panel) end
  // Bumped each time the expiry timer fires, so the timer always rearms for whatever is left.
  const [expiryChecks, setExpiryChecks] = useState(0)

  // Why layout: a newly hidden panel must be stamped (and the cap applied) before paint.
  useLayoutEffect(() => {
    // FORK(plugin-transient-panel) begin
    if (promotedTab !== null) {
      return
    }
    // FORK(plugin-transient-panel) end
    setRetention((previous) =>
      reconcilePluginPanelRetention(previous, { shown: shownTabKey, retainable, now: now() })
    )
    // FORK(plugin-transient-panel) begin
    // was: [now, retainable, shownTabKey]
  }, [now, promotedTab, retainable, shownTabKey])
  // FORK(plugin-transient-panel) end

  useEffect(() => {
    const expiresAt = nextPluginPanelRetentionExpiry(retention)
    // FORK(plugin-transient-panel) begin
    // was: if (expiresAt === null) {
    if (promotedTab !== null || expiresAt === null) {
      // FORK(plugin-transient-panel) end
      return
    }
    const timer = setTimeout(
      () => {
        setRetention((previous) =>
          reconcilePluginPanelRetention(previous, { shown: shownTabKey, retainable, now: now() })
        )
        // A timer can fire before the clock reaches the deadline, leaving the state unchanged.
        setExpiryChecks((checks) => checks + 1)
      },
      Math.max(0, expiresAt - now())
    )
    return () => clearTimeout(timer)
    // FORK(plugin-transient-panel) begin
    // was: [expiryChecks, now, retainable, retention, shownTabKey]
  }, [expiryChecks, now, promotedTab, retainable, retention, shownTabKey])
  // FORK(plugin-transient-panel) end

  const onEvict = useCallback(
    (tabKey: string) => setRetention((previous) => evictHiddenPluginPanel(previous, tabKey)),
    []
  )

  // Until the layout effect reconciles: drop panels that may not stay, and add the shown one last
  // (appending never moves a mounted slot).
  const slots = retention
    .map((entry) => entry.tabKey)
    .filter((tabKey) => tabKey === shownTabKey || retainable(tabKey))
  if (shownTabKey !== null && !slots.includes(shownTabKey)) {
    slots.push(shownTabKey)
  }
  // FORK(plugin-transient-panel) begin: keep the promoted slot and defer a duplicate
  const renderedSlots =
    transient?.host === 'root' ? slots.filter((tabKey) => tabKey !== transient.tabKey) : slots
  if (transient?.host === 'sidebar' && !renderedSlots.includes(transient.tabKey)) {
    renderedSlots.push(transient.tabKey)
  }
  // was: slots.length and slots.map
  if (renderedSlots.length === 0) {
    return null
  }
  return (
    <>
      {renderedSlots.map((tabKey) => (
        <PluginPanelSlot
          key={tabKey}
          tabKey={tabKey}
          visible={tabKey === shownTabKey}
          onEvict={onEvict}
        />
      ))}
    </>
  )
  // FORK(plugin-transient-panel) end
}
