(() => {
  'use strict';

  window.confirmAction = (title, detail, label = '确认', { destructive = false } = {}) => {
    let dialog = document.getElementById('confirmDialog');
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'confirmDialog';
      dialog.setAttribute('aria-labelledby', 'confirmTitle');
      dialog.setAttribute('aria-describedby', 'confirmBody');
      dialog.innerHTML = `
        <form method="dialog">
          <h2 id="confirmTitle"></h2>
          <p id="confirmBody"></p>
          <div class="dialog-actions">
            <button class="btn" id="confirmCancel" type="submit" value="cancel" autofocus>取消</button>
            <button class="btn primary" id="confirmOk" type="submit" value="ok">确认</button>
          </div>
        </form>`;
      document.body.append(dialog);
    }
    if (dialog.open) return Promise.resolve(false);
    dialog.querySelector('#confirmTitle').textContent = title;
    dialog.querySelector('#confirmBody').textContent = detail;
    const confirmButton = dialog.querySelector('#confirmOk');
    confirmButton.textContent = label;
    confirmButton.classList.toggle('danger', destructive);
    confirmButton.classList.toggle('primary', !destructive);
    dialog.returnValue = '';
    dialog.showModal();
    return new Promise(resolve => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok'), { once: true });
    });
  };
})();
