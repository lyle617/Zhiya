(() => {
  'use strict';
  document.addEventListener('DOMContentLoaded', () => {
    const api = window.exam2pdfDesktop;
    if (!api?.getAccountContext) return;

    const el = id => document.getElementById(id);
    const escape = window.KnowledgeRender.escape;
    const button = el('openWebAccounts');
    const dialog = document.createElement('dialog');
    dialog.id = 'webAccountDialog';
    dialog.className = 'knowledge-dialog';
    dialog.setAttribute('aria-label', '家庭账号');
    dialog.innerHTML = `
      <div class="section-head"><h2 id="webAccountTitle">家庭账号</h2><button class="btn" type="button" id="closeWebAccounts">关闭</button></div>
      <p id="webAccountMessage" class="notice-info" role="status"></p>
      <div id="webMemberList"></div>
      <form id="webMemberForm" hidden>
        <h3>添加家庭成员</h3>
        <label>称呼<input id="webMemberName" maxlength="80" required></label>
        <label>登录用户名<input id="webMemberUsername" minlength="3" maxlength="80" autocomplete="off" autocapitalize="none" required></label>
        <label>初始密码<input id="webMemberPassword" type="password" minlength="15" maxlength="256" autocomplete="new-password" required></label>
        <label>角色<select id="webMemberRole"><option value="child">孩子</option><option value="parent">家长</option></select></label>
        <label id="webMemberStudentLabel">关联学生<select id="webMemberStudent"></select></label>
        <button class="btn primary" type="submit">建立账号</button>
      </form>`;
    document.body.append(dialog);

    const resetDialog = document.createElement('dialog');
    resetDialog.id = 'webMemberResetDialog';
    resetDialog.className = 'knowledge-dialog';
    resetDialog.setAttribute('aria-labelledby', 'webMemberResetTitle');
    resetDialog.innerHTML = `
      <form id="webMemberResetForm">
        <h2 id="webMemberResetTitle">重置密码</h2>
        <p id="webMemberResetName"></p>
        <label>新密码<input id="webMemberNewPassword" type="password" minlength="15" maxlength="256" autocomplete="new-password" required></label>
        <p id="webMemberResetError" class="notice-error" role="alert"></p>
        <div class="dialog-actions"><button class="btn" type="button" id="cancelWebMemberReset">取消</button><button class="btn primary" type="submit">重置并退出旧登录</button></div>
      </form>`;
    document.body.append(resetDialog);

    const rebindDialog = document.createElement('dialog');
    rebindDialog.id = 'webMemberRebindDialog';
    rebindDialog.className = 'knowledge-dialog';
    rebindDialog.setAttribute('aria-labelledby', 'webMemberRebindTitle');
    rebindDialog.innerHTML = `
      <form id="webMemberRebindForm">
        <h2 id="webMemberRebindTitle">更换关联学生</h2>
        <p id="webMemberRebindCurrent"></p>
        <label>关联到<select id="webMemberRebindStudent" required></select></label>
        <p>保存后，孩子需用原密码重新登录，将看到新关联学生的资料。学习记录保留在各自档案中。</p>
        <p id="webMemberRebindStatus" class="notice-info" role="status"></p>
        <div class="dialog-actions"><button class="btn" type="button" id="cancelWebMemberRebind">取消</button><button class="btn primary" type="submit">确认更换</button></div>
      </form>`;
    document.body.append(rebindDialog);

    const memberForm = el('webMemberForm');
    const resetForm = el('webMemberResetForm');
    const rebindForm = el('webMemberRebindForm');
    const rebindSelect = el('webMemberRebindStudent');
    const rebindStatus = el('webMemberRebindStatus');
    const message = el('webAccountMessage');
    let account, members = [], resetTarget, rebindTarget;

    function studentOptions(students) {
      return students.map(student => `<option value="${escape(student.id)}">${escape(student.name)}</option>`).join('');
    }

    function syncRole() {
      const child = el('webMemberRole').value === 'child';
      el('webMemberStudentLabel').hidden = !child;
      el('webMemberStudent').required = child;
    }

    async function refresh() {
      account = await api.getAccountContext();
      members = await api.getFamilyMembers();
      el('webAccountTitle').textContent = account.tenantName + ' · 家庭账号';
      el('webMemberList').innerHTML = members.map(member => {
        const description = member.role === 'parent'
          ? '家长'
          : '孩子 · ' + (account.students.find(student => student.id === member.studentId)?.name || '学生关联失效');
        return `<div class="member">
          <div><strong>${escape(member.name)} · ${escape(member.username)}</strong><small>${escape(description)} · ${member.disabled ? '已停用' : '启用中'}</small></div>
          <div class="member-actions">
            ${member.role === 'child' ? `<button class="btn small-btn" type="button" data-rebind-member="${escape(member.id)}">更换关联学生</button>` : ''}
            <button class="btn small-btn" type="button" data-reset-member="${escape(member.id)}">重置密码</button>
            <button class="btn small-btn" type="button" data-toggle-member="${escape(member.id)}">${member.disabled ? '启用' : '停用'}</button>
          </div>
        </div>`;
      }).join('');
      el('webMemberStudent').innerHTML = studentOptions(account.students);
      syncRole();
      memberForm.hidden = false;
    }

    async function submit(form, notice, operation) {
      const submitButton = form.querySelector('[type=submit]');
      if (submitButton.disabled) return;
      submitButton.disabled = true;
      notice.textContent = '正在保存…';
      try { await operation(); }
      catch (error) { notice.textContent = error.message || '操作失败，请重试。'; }
      finally { submitButton.disabled = false; }
    }

    button.onclick = async () => {
      memberForm.hidden = true;
      el('webMemberList').replaceChildren();
      message.textContent = '正在读取家庭账号…';
      dialog.showModal();
      try { await refresh(); message.textContent = ''; }
      catch (error) { message.textContent = error.message || '读取失败，请重试。'; }
    };
    el('closeWebAccounts').onclick = () => dialog.close();
    dialog.addEventListener('close', () => { el('webMemberPassword').value = ''; });
    el('webMemberRole').onchange = syncRole;
    memberForm.onsubmit = event => {
      event.preventDefault();
      void submit(memberForm, message, async () => {
        await api.manageFamilyMember({
          action: 'create',
          name: el('webMemberName').value,
          username: el('webMemberUsername').value,
          password: el('webMemberPassword').value,
          role: el('webMemberRole').value,
          studentId: el('webMemberStudent').value
        });
        memberForm.reset();
        await refresh();
        message.textContent = '账号已建立，可以直接登录。';
      });
    };

    el('webMemberList').onclick = async event => {
      const reset = event.target.closest('[data-reset-member]');
      const toggle = event.target.closest('[data-toggle-member]');
      const rebind = event.target.closest('[data-rebind-member]');
      const id = reset?.dataset.resetMember || toggle?.dataset.toggleMember || rebind?.dataset.rebindMember;
      if (!id) return;
      const target = members.find(member => member.id === id);
      if (!target) return;
      if (rebind) {
        rebindTarget = target;
        const current = account.students.find(student => student.id === target.studentId);
        const choices = account.students.filter(student => student.id !== target.studentId);
        el('webMemberRebindCurrent').textContent = target.username + ' 当前关联：' + (current?.name || '无有效档案');
        rebindSelect.innerHTML = '<option value="">选择学生</option>' + studentOptions(choices);
        rebindSelect.disabled = !choices.length;
        rebindForm.querySelector('[type=submit]').disabled = true;
        rebindStatus.textContent = choices.length ? '' : '当前只有这一个学生档案。';
        rebindDialog.showModal();
        return;
      }
      if (reset) {
        resetTarget = target;
        el('webMemberResetName').textContent = target.name + ' · ' + target.username;
        el('webMemberResetError').textContent = '';
        resetDialog.showModal();
        return;
      }
      const verb = target.disabled ? '启用' : '停用';
      if (!await window.confirmAction(verb + '账号', target.disabled ? target.username : '停用 ' + target.username + ' 会结束此账号的当前登录。', verb, { destructive: !target.disabled })) return;
      toggle.disabled = true;
      try {
        await api.manageFamilyMember({ action: 'disabled', id: target.id, disabled: !target.disabled });
        if (target.id === account.userId && !target.disabled) { location.assign('/login'); return; }
        await refresh();
        message.textContent = '账号已' + verb + '。';
      } catch (error) { message.textContent = error.message || '操作失败，请重试。'; }
      finally { toggle.disabled = false; }
    };

    el('cancelWebMemberReset').onclick = () => resetDialog.close();
    resetDialog.addEventListener('close', () => resetForm.reset());
    resetForm.onsubmit = event => {
      event.preventDefault();
      void submit(resetForm, el('webMemberResetError'), async () => {
        await api.manageFamilyMember({ action: 'password', id: resetTarget.id, password: el('webMemberNewPassword').value });
        resetDialog.close();
        if (resetTarget.id === account.userId) { location.assign('/login'); return; }
        message.textContent = '密码已重置，旧登录已退出。';
      });
    };

    rebindSelect.onchange = () => { rebindForm.querySelector('[type=submit]').disabled = !rebindSelect.value; };
    el('cancelWebMemberRebind').onclick = () => rebindDialog.close();
    rebindDialog.addEventListener('cancel', event => {
      if (el('cancelWebMemberRebind').disabled) event.preventDefault();
    });
    rebindForm.onsubmit = event => {
      event.preventDefault();
      if (!rebindTarget || !rebindSelect.value) return;
      const id = rebindTarget.id;
      const cancel = el('cancelWebMemberRebind');
      cancel.disabled = rebindSelect.disabled = true;
      void submit(rebindForm, rebindStatus, async () => {
        try {
          await api.manageFamilyMember({
            action: 'rebind-student', id, studentId: rebindSelect.value,
            expectedStudentId: rebindTarget.studentId ?? null
          });
          rebindDialog.close();
          message.textContent = '关联已更新，请让孩子重新登录。';
          try { await refresh(); }
          catch { message.textContent = '关联已更新。请重新打开家庭账号查看。'; }
          el('webMemberList').querySelector(`[data-rebind-member="${CSS.escape(id)}"]`)?.focus();
        } finally {
          cancel.disabled = rebindSelect.disabled = false;
        }
      });
    };
  });
})();
