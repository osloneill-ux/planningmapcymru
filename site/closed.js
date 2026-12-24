// Council and town pages are built overnight. If the comment period of a listed application has
// ended since then, say so instead of "Open for comment".
{
  const today = new Date().toLocaleDateString("sv");   // the Swedish format is YYYY-MM-DD, like data-close
  for (const li of document.querySelectorAll("[data-close]")) {
    if (li.dataset.close >= today) continue;
    li.querySelector(".tag.notice").remove();
    li.querySelector(".closes").textContent = li.parentElement.dataset.closed;
  }
}
