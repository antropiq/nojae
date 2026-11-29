import { MessageList } from './conversation/MessageList'

/** Placeholder screen: the composer, tools and meters replace its body. */
export function WorkBenchView() {
  return (
    <section data-testid="workbench-view" role="tabpanel" aria-label="WorkBench">
      <MessageList />
    </section>
  )
}
