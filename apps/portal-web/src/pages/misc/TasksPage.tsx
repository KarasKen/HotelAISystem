import { t, useTasksPage, type Session } from "@hotel/client-core";

export function TasksPage(props: { session: Session }) {
  const tasks = useTasksPage(props.session);
  return (
    <section className="panel">
      <h2>{tasks.title}</h2>
      {tasks.loading ? <p>{t("加载中…")}</p> : null}
      {tasks.error ? <p className="error">{tasks.error}</p> : null}
      <ul className="list">
        {tasks.items.map((task) => (
          <li key={task.id}>
            <strong>{task.title}</strong> · {task.statusText} · {task.priority}
            {task.actions.length > 0 ? (
              <div className="row">
                {task.actions.map((item) => (
                  <button
                    key={item.action}
                    type="button"
                    disabled={tasks.busyId === task.id}
                    onClick={() => void tasks.act(task.id, item.action)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {tasks.emptyText ? <p className="muted">{tasks.emptyText}</p> : null}
    </section>
  );
}
