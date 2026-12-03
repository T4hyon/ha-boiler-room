/* Host the same designer as dist/designer.html, with Home Assistant as its file store. */
(function (root) {
  'use strict';
  const template = /*__TEMPLATE__*/null;
  const drafts = new Map();
  const errorText = (err) => err?.message || err?.code || String(err);
  const keyFor = (panel) => panel.hass.user.id || panel.hass.user.name || 'admin';

  class Session {
    constructor(panel, { layout, revision, loaded }) {
      this.key = keyFor(panel);
      this.revision = revision;
      this.loaded = loaded;
      this.editor = new root.HPDesigner.Editor(layout, { tab: panel._cur?.id });
      this.node = document.createElement('div');
      this.node.className = 'designer-surface';
      this.shadow = this.node.attachShadow({ mode: 'open' });
      this.shadow.innerHTML = `${template}
<dialog id="leave-editor" aria-labelledby="leave-title">
 <h3 id="leave-title">Discard unsaved layout changes?</h3>
 <p>Your changes have not been saved to Home Assistant.</p>
 <div class="acts"><button id="keep-editing" autofocus>Keep editing</button><button id="discard" class="danger">Discard changes</button></div>
</dialog>
<dialog id="save-conflict" aria-labelledby="conflict-title">
 <h3 id="conflict-title">Layout files changed on disk</h3>
 <p>Reload from disk to discard your edits and open the current version, or overwrite the disk version with your edits. Overwriting backs up the files it replaces.</p>
 <div class="acts"><button id="conflict-cancel" autofocus>Keep editing</button><button id="conflict-reload">Reload from disk</button><button id="conflict-overwrite" class="danger">Overwrite disk</button></div>
</dialog>`;
      this.$('b-save-ha').onclick = () => this.save();
      this.$('b-back').onclick = () => this.back();
      this.$('keep-editing').onclick = () => this.$('leave-editor').close();
      this.$('discard').onclick = () => this.detach();
      this.$('conflict-cancel').onclick = () => {
        this.conflictRevision = null;
        this.$('save-conflict').close();
      };
      this.$('save-conflict').addEventListener('cancel', () => { this.conflictRevision = null; });
      this.$('conflict-reload').onclick = () => this.reload();
      this.$('conflict-overwrite').onclick = () => this.save(this.conflictRevision);
      this.guard = (event) => {
        if (!this.editor.unsaved) return;
        event.preventDefault();
        event.returnValue = true;
      };
    }

    $(id) { return this.shadow.getElementById(id); }

    attach(panel) {
      this.panel = panel;
      panel._designerSession = this;
      panel.$('panel-view').hidden = true;
      panel.$('designer').hidden = false;
      panel.$('designer').append(this.node);
      this.ui ??= root.HPDesignerUI.mount(this.shadow, {
        editor: this.editor, onDraw: () => this.updateStatus(), save: () => this.save(),
        partsContext: () => ({ states: this.panel?.hass.states, bindings: this.panel?._bindings }),
      });
      this.updateStatus();
      this.refreshParts();
      this.$('b-back').focus();
      if (this.conflictRevision) this.$('save-conflict').showModal();
    }

    refreshParts() { this.ui?.refreshParts(); }

    updateStatus() {
      if (this.dirtyVersion !== this.editor.version) {
        this.dirtyVersion = this.editor.version;
        this.unsaved = this.editor.unsaved;
        if (this.unsaved && !this.guarding) {
          window.addEventListener('beforeunload', this.guard);
          this.guarding = true;
        } else if (!this.unsaved) this.clearGuard();
      }
      this.$('b-save-ha').classList.toggle('primary', this.unsaved);
      this.$('saved').textContent = this.busy || (this.unsaved ? 'Unsaved changes' : this.saved ? 'Saved to Home Assistant' : '');
    }

    clearGuard() {
      if (this.guarding) window.removeEventListener('beforeunload', this.guard);
      this.guarding = false;
    }

    back() {
      this.shadow.activeElement?.blur();
      if (this.editor.unsaved) this.$('leave-editor').showModal();
      else this.detach();
    }

    detach(preserve = false) {
      if (!this.panel) return;
      this.shadow.activeElement?.blur();
      this.ui?.cancelGesture();
      for (const dialog of this.shadow.querySelectorAll('dialog[open]')) dialog.close();
      const panel = this.panel;
      this.panel = null;
      this.node.remove();
      panel._designerSession = null;
      panel.$('designer').hidden = true;
      panel.$('panel-view').hidden = false;
      panel._schedule();
      // HA's sidebar and browser Back can remove the panel without unloading the page.
      // Keep that draft (including its undo history and original revision) until re-opened.
      if (preserve && (this.editor.unsaved || this.busy)) {
        drafts.set(this.key, this);
        this.updateStatus();
      } else {
        this.clearGuard();
        if (panel.isConnected) {
          panel._renderToolbar();
          panel.$('tb').querySelector('[data-action="edit-layout"]')?.focus();
        }
      }
    }

    setNotice(message = '') {
      const el = this.$('ha-notice');
      el.textContent = message;
      el.hidden = !message;
    }

    show({ layout, revision, loaded, warnings }) {
      this.ui.load(layout);
      this.revision = revision;
      this.loaded = loaded;
      this.setNotice(warnings.join(' '));
    }

    async request(status, msg, receive) {
      if (!this.panel || this.busy) return;
      const hass = this.panel.hass;
      this.$('save-conflict').close();
      this.conflictRevision = null;
      this.setNotice();
      this.busy = status;
      this.$('app').inert = true;
      this.updateStatus();
      try {
        receive(await hass.callWS(msg));
      } catch (err) {
        this.setNotice(`Could not ${msg.type.endsWith('_save') ? 'save' : 'reload'} the layout: ${errorText(err)}`);
      } finally {
        this.busy = null;
        this.$('app').inert = false;
        this.updateStatus();
        if (this.panel) {
          if (this.conflictRevision) this.$('save-conflict').showModal();
          else this.$('b-save-ha').focus();
        } else if (!this.unsaved && drafts.get(this.key) === this) drafts.delete(this.key);
      }
    }

    save(revision = this.revision) {
      this.shadow.activeElement?.blur(); // Apply a pending text edit before serializing.
      this.ui.cancelGesture();
      const msg = { type: 'heating_panel/editor_save', layout: this.editor.layout(), revision, loaded: this.loaded };
      return this.request('Saving…', msg, (result) => {
        if (result.conflict) {
          this.conflictRevision = result.revision;
          return;
        }
        // A plain layout saved as a project comes back with the whole drawing library.
        if (result.layout) this.show(result);
        else {
          this.revision = result.revision;
          this.loaded = result.loaded;
        }
        this.editor.markExported();
        this.dirtyVersion = null;
        this.saved = true;
      });
    }

    reload() {
      return this.request('Reloading…', { type: 'heating_panel/editor_load' }, (view) => {
        this.show(view);
        this.saved = false;
      });
    }
  }

  root.HPPanelDesigner = {
    async open(panel) {
      const key = keyFor(panel);
      const draft = drafts.get(key);
      const result = draft ? null : await panel.hass.callWS({ type: 'heating_panel/editor_load' });
      if (!panel.isConnected || !panel._isAdmin) return;
      const session = draft || new Session(panel, result);
      try { session.attach(panel); } catch (err) { session.detach(!!draft); throw err; }
      drafts.delete(key);
      if (!draft) session.setNotice(result.warnings.join(' '));
      else if (!draft.busy && !draft.conflictRevision) session.setNotice('Your unsaved layout was restored.');
    },
  };
})(window);
