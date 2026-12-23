import type { Context } from '@eddym06/cordis'
import { IconGaugeOutline16 } from '@eddym06/traceagent-client-ui-primitives'
import type { PropsLocale } from '@eddym06/traceagent-client-ui-slots'
import type { ToolCallViewProps } from '../../contract/slots.ts'
import { AUDIO_TOOLS, audioCardModel, isAudioTool, type AudioToolName } from '../models/audio-card-model.ts'
import { toolRowModel } from '../models/tool-call-model.ts'
import { ToolRow } from '../components/ToolRow.tsx'
import { CONVERSATION_NS as NS } from '../../locale.ts'

type AudioRowProps = ToolCallViewProps & PropsLocale<'conversation'>

const AUDIO_TITLE_KEYS = {
  audio_inspect: 'tool.title.audioInspect',
  audio_events: 'tool.title.audioEvents',
  audio_transcribe: 'tool.title.audioTranscribe',
  audio_browser_listen: 'tool.title.audioListen',
} as const satisfies Record<AudioToolName, string>

/** Shows an audio tool call; a settled result expands to its levels, segment timeline and transcript. */
export function AudioRow({ toolName, block, inspect, t }: AudioRowProps) {
  const model = toolRowModel(toolName, block)
  return (
    <ToolRow
      t={t}
      variant={model.variant}
      toolName={toolName}
      icon={<IconGaugeOutline16 size={14} />}
      title={t(isAudioTool(toolName) ? AUDIO_TITLE_KEYS[toolName] : model.titleKey)}
      summary={model.summary}
      output={model.output}
      errorSummary={model.errorSummary}
      audio={audioCardModel(toolName, block)}
      state={model.state}
      inspect={inspect}
    />
  )
}

/** Registers the conversation rows of the four audio tools. */
export const audioToolview = {
  name: 'audio-toolview',
  inject: ['slots'],
  apply(ctx: Context): void {
    ctx.slots.inject('tool.call.toolview', function* () {
      for (const tool of AUDIO_TOOLS) yield ctx.slots.register({ name: 'tool.call.toolview', key: tool, locale: NS }, AudioRow)
    })
  },
}
