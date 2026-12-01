import {
  useRawToolCommands,
  useRawWorkflowContext,
} from '../../RawWorkflowContext'
import { LookLibrary } from './LookLibrary'

/** The look library as the desktop surface shows it, from the tool context. */
export function DesktopLookLibrary() {
  const props = useRawWorkflowContext()
  const commands = useRawToolCommands()
  return (
    <LookLibrary
      library={props.lookLibrary}
      page={props.lookPage}
      disabled={!props.toolAvailability.desktop.lutApplication.available}
      onLookLoad={commands.onLutLoad}
      onOpen={commands.onLookOpen}
      onRemove={commands.onLookRemove}
      onlineLutSources={props.onlineLutSources}
    />
  )
}
