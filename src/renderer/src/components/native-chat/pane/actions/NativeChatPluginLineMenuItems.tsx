import { Puzzle } from 'lucide-react'
import { toast } from 'sonner'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { usePluginCommands } from '@/store/plugins/catalog/plugin-contribution-catalog'
import type { NativeChatReplySource } from '@/store/native-chat/replies/native-chat-reply-target'

/** A plugin command with this id start is offered on a chat message: a naming rule, so that no
 *  manifest field is new. Run elsewhere, such a command gets no args. */
export const PLUGIN_CHAT_LINE_COMMAND_PREFIX = 'chat-line-'

/** The chat a message is in, as `chat.reveal` takes it. */
export type NativeChatLineChat = { workspaceId: string; chatSessionId: string }

export function NativeChatPluginLineMenuItems({
  chat,
  line,
  selectedText
}: {
  chat: NativeChatLineChat
  line: Pick<NativeChatReplySource, 'messageId' | 'author' | 'text'>
  /** The words the menu was opened on; empty for the whole message. */
  selectedText: string
}): React.JSX.Element {
  const t = useTranslate()
  const commands = usePluginCommands().filter(
    (command) =>
      command.handler.type === 'worker' && command.id.startsWith(PLUGIN_CHAT_LINE_COMMAND_PREFIX)
  )
  return (
    <>
      {commands.map((command) => (
        <DropdownMenuItem
          key={`${command.pluginKey}/${command.id}`}
          onSelect={() =>
            void window.api.plugins
              .invokeCommand({
                pluginKey: command.pluginKey,
                commandId: command.id,
                args: {
                  ...chat,
                  messageId: line.messageId,
                  author: line.author,
                  text: selectedText.trim() ? selectedText : line.text
                }
              })
              .catch(() => {
                toast.error(t('auto.App.pluginCommandFailed', 'Could not run the plugin command.'))
              })
          }
        >
          <Puzzle />
          {command.title}
        </DropdownMenuItem>
      ))}
    </>
  )
}
