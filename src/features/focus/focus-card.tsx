export function FocusCard() {
  return (
    <article aria-labelledby="task-title">
      <p className="demo">示範資料</p>
      <h2 id="task-title">整理功課大綱</h2>
      <p className="lead">打開題目，在草稿列出三個要回答的問題。</p>
      <dl>
        <dt>推薦原因</dt>
        <dd>功課三天後到期，現在的空檔足夠完成大綱。</dd>
        <dt>建議時間</dt>
        <dd>10 分鐘</dd>
        <dt>完成條件</dt>
        <dd>草稿已儲存，並列出三個問題。</dd>
      </dl>
    </article>
  );
}
