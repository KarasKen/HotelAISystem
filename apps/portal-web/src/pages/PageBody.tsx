import { CONFIG_PAGE_COPY, type PageBlock, type Session } from "@hotel/client-core";
import { OrgPage } from "./org/OrgPage";
import { AuditPage } from "./misc/AuditPage";
import { ChatPage } from "./misc/ChatPage";
import { BillingPage } from "./misc/BillingPage";
import { FinancePage } from "./misc/FinancePage";
import { GuestPage } from "./misc/GuestPage";
import { HomePage } from "./misc/HomePage";
import { LlmPage } from "./misc/LlmPage";
import { PadPage } from "./misc/PadPage";
import { PersonalSettingsPanel } from "./misc/PersonalSettingsPanel";
import { RoomsPage } from "./misc/RoomsPage";
import { TasksPage } from "./misc/TasksPage";

function Block(props: { block: PageBlock; session: Session }) {
  const { session } = props;
  switch (props.block) {
    case "org":
      return <OrgPage session={session} />;
    case "rooms":
      return <RoomsPage session={session} />;
    case "config":
      return (
        <section className="panel">
          <h2>{CONFIG_PAGE_COPY.title}</h2>
          <p>{CONFIG_PAGE_COPY.body}</p>
        </section>
      );
    case "finance":
      return <FinancePage session={session} />;
    case "billing":
      return <BillingPage session={session} />;
    case "llm":
      return <LlmPage session={session} />;
    case "settings":
      return <PersonalSettingsPanel session={session} />;
    case "audit":
      return <AuditPage session={session} />;
    case "tasks":
      return <TasksPage session={session} />;
    case "home":
      return <HomePage session={session} />;
    case "chat":
      return <ChatPage session={session} />;
    case "pad":
      return <PadPage session={session} />;
    case "guest":
      return <GuestPage session={session} />;
  }
}

/** 页面正文：由 client-core 的 pageBlocks 决定显示哪些块，这里只负责把块画出来 */
export function PageBody(props: { blocks: PageBlock[]; session: Session }) {
  return (
    <>
      {props.blocks.map((block) => (
        <Block key={block} block={block} session={props.session} />
      ))}
    </>
  );
}
