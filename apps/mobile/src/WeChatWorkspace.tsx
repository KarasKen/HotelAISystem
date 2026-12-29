import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { t, tk, useChatWorkspace, type ChatTab, type Session } from "@hotel/client-core";
import { Avatar } from "./Avatar";
import { ChatPane } from "./chat/ChatPane";
import { TaskBoard } from "./chat/TaskBoard";
import { avatarColorStyle, styles } from "./chat/styles";
import { MobileSettingsMenu } from "./pages/misc/MobileSettingsMenu";
import { OrgPage } from "./pages/org/OrgPage";

const TABS: ReadonlyArray<{ id: ChatTab; label: string }> = [
  { id: "messages", label: tk("消息") },
  { id: "contacts", label: tk("通讯录") },
  { id: "tasks", label: tk("任务") },
  { id: "settings", label: tk("设置") },
];

export function WeChatWorkspace(props: { session: Session; onLogout: () => void; initialTab?: ChatTab }) {
  const { session } = props;
  const ws = useChatWorkspace(session, props.initialTab ? { initialTab: props.initialTab } : {});

  return (
    <View style={styles.shell}>
      <View style={styles.header}>
        <Pressable style={styles.me} accessibilityLabel={t("切换区域")} onPress={ws.toggleRegionMenu}>
          <Avatar url={ws.meAvatarUrl} text={ws.meText} style={styles.meAvatar} />
        </Pressable>
        <View style={styles.headerText}>
          <Text style={styles.channel}>App</Text>
          <Text style={styles.title}>{ws.chatOpen && ws.chat ? ws.chat.title : session.displayName}</Text>
          <Text style={styles.headerMuted}>
            {ws.roleText} · {ws.regionLabel}
          </Text>
        </View>
      </View>
      {ws.regionOpen ? (
        <View style={styles.regionMenu}>
          {ws.regionOptions.map((option) => (
            <Pressable key={option.id} onPress={() => ws.chooseRegion(option.id)}>
              <Text style={option.active ? styles.active : styles.muted}>{option.label}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {ws.tab === "messages" && ws.chat ? (
        <View style={styles.chatBody}>
          {ws.error ? <Text style={styles.error}>{ws.error}</Text> : null}
          <ChatPane ws={ws} />
        </View>
      ) : (
      <ScrollView contentContainerStyle={styles.body}>
        {ws.error ? <Text style={styles.error}>{ws.error}</Text> : null}

        {ws.tab === "messages" && !ws.chat ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{ws.listTitle}</Text>
            <TextInput
              style={styles.input}
              placeholder={ws.searchPlaceholder}
              value={ws.query}
              onChangeText={ws.setQuery}
            />
            {ws.isOwner ? (
              <View style={styles.modes}>
                <Pressable onPress={() => ws.setOwnerHideAi(false)}>
                  <Text style={!ws.ownerHideAi ? styles.active : styles.muted}>{t("全部消息")}</Text>
                </Pressable>
                <Pressable onPress={() => ws.setOwnerHideAi(true)}>
                  <Text style={ws.ownerHideAi ? styles.active : styles.muted}>{t("隐藏 AI 消息")}</Text>
                </Pressable>
              </View>
            ) : null}
            {ws.sessions.map((row) => (
              <View key={row.key} style={[styles.row, row.pinned ? styles.pinned : null]}>
                <Pressable style={styles.rowMainPress} onPress={() => void ws.openSession(row.session)}>
                  <Avatar
                    url={ws.avatarUrlOf(row.avatarId)}
                    text={row.avatarText}
                    style={[styles.avatar, avatarColorStyle(row.roleClass)]}
                    gray={row.closed}
                    offline={row.offline}
                  />
                  <View style={styles.rowMain}>
                    <Text style={styles.name}>
                      {row.pinned ? t("置顶 · {title}", { title: row.title }) : row.title}
                    </Text>
                    <Text style={row.isAi ? styles.aiPreview : styles.muted} numberOfLines={1}>
                      {row.preview}
                    </Text>
                  </View>
                  {row.unread > 0 ? <Text style={styles.badge}>{row.unread}</Text> : null}
                </Pressable>
                <Pressable onPress={() => ws.togglePin(row.key)}>
                  <Text style={row.userPinned ? styles.active : styles.muted}>{row.userPinned ? t("取消置顶") : t("置顶")}</Text>
                </Pressable>
              </View>
            ))}
            {ws.sessions.length === 0 ? (
              <Text style={styles.muted}>{t("还没有会话。到通讯录点开头像即可聊天。")}</Text>
            ) : null}
          </View>
        ) : null}

        {ws.tab === "contacts" ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{ws.listTitle}</Text>
            <TextInput
              style={styles.input}
              placeholder={ws.searchPlaceholder}
              value={ws.query}
              onChangeText={ws.setQuery}
            />
            <View style={styles.modes}>
              <Pressable onPress={() => ws.setContactMode("all")}>
                <Text style={ws.contactMode === "all" ? styles.active : styles.muted}>{t("全员")}</Text>
              </Pressable>
              <Pressable onPress={() => ws.setContactMode("branch")}>
                <Text style={ws.contactMode === "branch" ? styles.active : styles.muted}>{t("分店模式")}</Text>
              </Pressable>
            </View>
            <Text style={styles.muted}>{t("群聊只包含人员账号，用于人员沟通。AI 账号以联系人形式出现。")}</Text>
            {ws.groups.map((row) => (
              <Pressable key={row.key} style={styles.row} onPress={() => void ws.openSession(row.session)}>
                <View style={[styles.avatar, styles.group]}>
                  <Text style={styles.avatarText}>{t("群")}</Text>
                </View>
                <View>
                  <Text style={styles.name}>{row.title}</Text>
                  <Text style={styles.muted}>{t("人员群")}</Text>
                </View>
              </Pressable>
            ))}
            {ws.contactGroups.map((group) => (
              <View key={group.title}>
                <Text style={styles.muted}>{group.title}</Text>
                {group.items.map((row) => (
                  <Pressable key={row.key} style={styles.row} onPress={() => void ws.openPerson(row.person)}>
                    <Avatar
                      url={ws.avatarUrlOf(row.avatarId)}
                      text={row.avatarText}
                      style={[styles.avatar, avatarColorStyle(row.roleClass)]}
                      gray={row.closed}
                      offline={row.offline}
                    />
                    <View style={styles.rowMain}>
                      <Text style={[styles.name, row.closed ? styles.nameClosed : null]}>{row.name}</Text>
                      <Text style={styles.muted}>{row.subtitle}</Text>
                    </View>
                    {row.unread > 0 ? <Text style={styles.badge}>{row.unreadLabel}</Text> : null}
                  </Pressable>
                ))}
              </View>
            ))}
          </View>
        ) : null}

        {ws.tab === "tasks" ? <TaskBoard ws={ws} /> : null}

        {ws.tab === "settings" ? (
          <MobileSettingsMenu
            session={session}
            activeRegion={ws.region}
            onLogout={props.onLogout}
            renderOrg={(activeRegion) => (
              <OrgPage session={session} {...(activeRegion ? { activeRegion } : {})} />
            )}
          />
        ) : null}      </ScrollView>
      )}
      <View style={styles.tabs}>
        {TABS.map((item) => (
          <Pressable key={item.id} style={styles.tab} onPress={() => ws.selectTab(item.id, { closeChat: true })}>
            <Text style={[styles.tabText, ws.tab === item.id ? styles.active : null]}>{t(item.label)}</Text>
            {item.id === "messages" && ws.unreadBadge ? <Text style={styles.tabBadge}>{ws.unreadBadge}</Text> : null}
            {item.id === "tasks" && ws.openTaskBadge ? <Text style={styles.tabBadge}>{ws.openTaskBadge}</Text> : null}
          </Pressable>
        ))}
      </View>
    </View>
  );
}
