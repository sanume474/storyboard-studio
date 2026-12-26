export function initWindowControls(): void {
  document.querySelectorAll<HTMLButtonElement>('button[data-win]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.win;
      if (act === 'min') void window.storyboardAPI?.minimizeWindow();
      else if (act === 'max') void window.storyboardAPI?.toggleMaximizeWindow();
      else if (act === 'close') void window.storyboardAPI?.closeWindow();
    });
  });
}
