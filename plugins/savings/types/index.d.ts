export type SavingsPeriod = {
  readHandoffs: number
  readTokensIn: number
  readTokensOut: number
  agentsJudged: number
  agentsToHaiku: number
  agentsToSonnet: number
  turnsJudged: number
  turnsLowered: number
  turnsRaised: number
  lowerings: Record<string, number>
  helperInput: number
  helperOutput: number
}

export type SavingsSummary = {
  today: SavingsPeriod
  all: SavingsPeriod
  since: number | null
  updatedAt: number
}

declare module 'claude-code' {
  interface PluginState {
    savings: { summary: Shaped<SavingsSummary | null> }
  }
}
