export function ConfigurationPage() {
  return (
    <section>
      <h2>服务目录 / 知识 / AI 配置</h2>
      <p>可视化编辑参数、选项、单位、部门、营业时段与 SLA。</p>
      <button type="button">草稿预览</button>
      <button type="button">发布 diff</button>
      <button type="button">回滚（生成新版本）</button>
      <p>已发布版本只读；停用不影响历史任务快照；发布失败保留草稿。</p>
    </section>
  );
}
