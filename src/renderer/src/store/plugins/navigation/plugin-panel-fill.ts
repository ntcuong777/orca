import { create } from 'zustand'

const STORAGE_KEY = 'orca:filled-plugin-panels'

function readFilledPanels(): readonly string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    return Array.isArray(saved) ? saved.filter((key) => typeof key === 'string') : []
  } catch {
    return []
  }
}

type PluginPanelFillState = {
  /** Tab keys of the plugin panels the person lets cover the workspace. */
  filledPanels: readonly string[]
  /** A filled panel is back at its sidebar width, so the work Orca brought forward can be seen. */
  steppedAside: boolean
  setFilled: (tabKey: string, filled: boolean) => void
  stepAside: () => void
  comeBack: () => void
}

export const usePluginPanelFillStore = create<PluginPanelFillState>()((set, get) => ({
  filledPanels: readFilledPanels(),
  steppedAside: false,
  setFilled: (tabKey, filled) => {
    const others = get().filledPanels.filter((key) => key !== tabKey)
    const filledPanels = filled ? [...others, tabKey] : others
    set({ filledPanels, steppedAside: false })
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(filledPanels))
    } catch {
      // Without storage the choice lasts until the window closes.
    }
  },
  stepAside: () => set((state) => (state.steppedAside ? state : { steppedAside: true })),
  comeBack: () => set((state) => (state.steppedAside ? { steppedAside: false } : state))
}))
