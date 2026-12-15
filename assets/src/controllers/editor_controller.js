import { Controller } from '@hotwired/stimulus';
import {
  EDITOR_PROPERTY, MODAL_PROPERTY, READY_EVENT, SET_CONTENT_EVENT,
} from '../constants.js';
import TipTapEditor from '../editor/tiptap-editor.js';
import HtmlCleaner from '../editor/html-cleaner.js';
import HtmlFormatter from '../editor/html-formatter.js';
import { analyzeContent } from '../editor/migration-diff.js';
import { renderDiffLists, renderDiffPreviews } from '../editor/diff-viewer.js';
import { DEFAULT_ADAPTER_NAME } from '../file-manager/default-adapter.js';
import { createFileManagerAdapter } from '../file-manager/registry.js';
import { isToolActive, parseToolArgs } from '../editor/tool-state.js';
import '../index.js';

// The base styles of ProseMirror, which TipTap would otherwise inject in a <style> tag (`injectCSS`) that a strict
// Content-Security-Policy refuses. Those of the libraries themselves, so that they follow their updates.
import 'prosemirror-view/style/prosemirror.css';
import 'prosemirror-gapcursor/style/gapcursor.css';

const MIN_HEIGHT = 120;
const RESIZE_STEP = 40;

export default class extends Controller {
  static targets = [
    'editor', 'input', 'toolbar', 'path', 'resizeHandle', 'contextMenu', 'modals',
    'tableForm', 'cellForm',
    'linkForm', 'linkUrlGroup', 'linkAnchorGroup',
    'imageForm',
    'templateForm',
    'anchorForm',
    'diffBanner', 'diffMessage', 'diffBefore', 'diffAfter', 'diffSignals', 'diffLines',
  ];

  static values = {
    translations: Object,
    fileManagerUrl: String,
    migrationDiff: Boolean,
    disabled: Boolean,
    fileManagerAdapter: {
      type: String,
      default: DEFAULT_ADAPTER_NAME,
    },
  };

  /** @var {TipTapEditor} */
  #wysiwygEditor;

  /** @var {AbortController} */
  #abortController;

  /** Original content and what the editor made of it, when the migration diff is on. */
  #migration = null;

  connect() {
    this.#abortController = new AbortController();

    this.#mountModals();

    const storedContent = this.inputTarget.value;

    try {
      const fileManagerAdapter = this.hasFileManagerUrlValue
        ? createFileManagerAdapter(this.fileManagerAdapterValue, this.fileManagerUrlValue)
        : null;

      this.#wysiwygEditor = new TipTapEditor({
        tableForm: this.hasTableFormTarget ? this.tableFormTarget : null,
        cellForm: this.hasCellFormTarget ? this.cellFormTarget : null,
        contextMenu: this.hasContextMenuTarget ? this.contextMenuTarget : null,
        linkForm: this.hasLinkFormTarget ? this.linkFormTarget : null,
        linkUrlGroup: this.hasLinkUrlGroupTarget ? this.linkUrlGroupTarget : null,
        linkAnchorGroup: this.hasLinkAnchorGroupTarget ? this.linkAnchorGroupTarget : null,
        imageForm: this.hasImageFormTarget ? this.imageFormTarget : null,
        templateForm: this.hasTemplateFormTarget ? this.templateFormTarget : null,
        anchorForm: this.hasAnchorFormTarget ? this.anchorFormTarget : null,
      }, {
        element: this.editorTarget,
        content: this.inputTarget.value || null,
        editorProps: {
          attributes: this.#editingAreaAttributes(),
          transformPastedHTML: (html) => HtmlCleaner.normalizeWordHtml(html),
        },
        onUpdate: () => {
          this.inputTarget.value = this.#wysiwygEditor.getHTML();
          this.#updateToolbarState();
          this.#updatePath();
        },
        onSelectionUpdate: () => {
          this.#updateToolbarState();
          this.#updatePath();
        },
      }, {
        placeholder: this.translationsValue.placeholder || null,
      }, fileManagerAdapter, {
        open: (el) => this.openModal(el),
        close: (el) => this.closeModal(el),
      });

      this.#wysiwygEditor.onSourceModeChange((isSourceMode) => this.#updateSourceModeUI(isSourceMode));

      this.#setupEventListeners();
      this.#updatePath();
    } catch (err) {
      throw new Error('Cannot instantiate the TipTap editor', { cause: err });
    }

    this.#applyDisabled();

    this.element[EDITOR_PROPERTY] = this.#wysiwygEditor;
    this.element.dispatchEvent(
      new CustomEvent(READY_EVENT, { bubbles: true, detail: { editor: this.#wysiwygEditor } }),
    );

    if (this.migrationDiffValue) {
      this.#checkMigration(storedContent);
    }
  }

  disconnect() {
    delete this.element[EDITOR_PROPERTY];
    this.#abortController.abort();
    this.#wysiwygEditor?.destroy();
  }

  disabledValueChanged() {
    this.#applyDisabled();
  }

  run(event) {
    const { command, args } = event.params;
    this.#wysiwygEditor?.runCommand(command, args);
    this.#updateToolbarState();
  }

  toggleSource() {
    if (!this.#wysiwygEditor) {
      return;
    }
    const newMode = !this.#wysiwygEditor.isSourceMode();

    if (newMode) {
      // The layout is for reading only: what is stored stays compact.
      this.inputTarget.value = HtmlFormatter.format(this.#wysiwygEditor.getHTML());
    } else {
      this.#wysiwygEditor.setContent(this.inputTarget.value);
      this.inputTarget.value = this.#wysiwygEditor.getHTML();
    }

    this.#wysiwygEditor.setSourceMode(newMode);
  }

  /**
   * Resizes the editing area (and the source view) by dragging the handle of the status bar.
   *
   * @param {PointerEvent} event
   */
  startResize(event) {
    event.preventDefault();

    const startY = event.clientY;
    const startHeight = this.#areaHeight();
    const { signal } = this.#abortController;
    const stop = new AbortController();
    const end = () => stop.abort();

    this.resizeHandleTarget.setPointerCapture?.(event.pointerId);
    this.resizeHandleTarget.addEventListener(
      'pointermove',
      (move) => this.#setAreaHeight(startHeight + move.clientY - startY),
      { signal: AbortSignal.any([signal, stop.signal]) },
    );
    this.resizeHandleTarget.addEventListener('pointerup', end, { signal: stop.signal });
    this.resizeHandleTarget.addEventListener('pointercancel', end, { signal: stop.signal });
  }

  /**
   * @param {KeyboardEvent} event
   */
  resizeWithKeyboard(event) {
    const direction = { ArrowUp: -1, ArrowDown: 1 }[event.key];

    if (undefined === direction) {
      return;
    }

    event.preventDefault();
    this.#setAreaHeight(this.#areaHeight() + direction * RESIZE_STEP);
  }

  openDiff() {
    if (!this.#migration || !this.hasDiffBeforeTarget) {
      return;
    }

    const { before, result } = this.#migration;

    renderDiffLists(this.diffSignalsTarget, this.diffLinesTarget, result);
    this.openModal(this.diffBeforeTarget);
    renderDiffPreviews(this.diffBeforeTarget, this.diffAfterTarget, before, result.after);
  }

  openFileManager() {
    this.#wysiwygEditor?.openFileManager();
  }

  /**
   * Opens the modal containing the given element.
   * Override this method to plug another modal system.
   *
   * @param {HTMLElement} element
   */
  openModal(element) {
    element?.closest('dialog')?.[MODAL_PROPERTY]?.open();
  }

  /**
   * Closes the modal containing the given element.
   * Override this method to plug another modal system.
   *
   * @param {HTMLElement} element
   */
  closeModal(element) {
    element?.closest('dialog')?.[MODAL_PROPERTY]?.close();
  }

  /**
   * The modals are shipped in a `<template>`: their forms would otherwise be parsed inside the host form, where
   * the HTML parser drops them and closes the host form too early. Inserting them with the DOM API keeps them nested
   * but isolated: their fields do not belong to the host form.
   */
  #mountModals() {
    if (!this.hasModalsTarget) {
      return;
    }

    const template = this.modalsTarget;

    this.element.append(template.content);
    template.remove();
  }

  #setupEventListeners() {
    const { signal } = this.#abortController;

    this.editorTarget.addEventListener(
      'contextmenu',
      (event) => {
        if (!this.disabledValue) {
          this.#wysiwygEditor.handleContextMenu(event);
        }
      },
      { signal },
    );

    // The context menu of a table, which a right click opens, is opened from the keyboard as well
    this.editorTarget.addEventListener(
      'keydown',
      (event) => {
        const opensMenu = event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey);

        if (opensMenu && !this.disabledValue && this.#wysiwygEditor.showContextMenuAtSelection()) {
          event.preventDefault();
        }
      },
      { signal },
    );

    this.element.addEventListener(
      SET_CONTENT_EVENT,
      (event) => this.#setContent(event.detail?.content ?? ''),
      { signal },
    );

    // The source view shows a laid out HTML: what gets submitted is always the compact one.
    this.element.closest('form')?.addEventListener('submit', () => {
      if (this.#wysiwygEditor.isSourceMode()) {
        this.#setContent(this.inputTarget.value);
      }
    }, { signal });

    document.addEventListener('click', () => this.#wysiwygEditor?.hideContextMenu(), { signal });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        this.#wysiwygEditor?.hideContextMenu();
      }
    }, { signal });
  }

  /**
   * The editing area stands for the textarea: it is a multiline text box named as the textarea is, by its own
   * `aria-labelledby` / `aria-label` or else by its labels, which are given an id when they have none.
   *
   * @returns {Object<string, string>}
   */
  #editingAreaAttributes() {
    const input = this.inputTarget;
    const attributes = { role: 'textbox', 'aria-multiline': 'true' };
    const labelledBy = input.getAttribute('aria-labelledby')
      || [...(input.labels ?? [])].map((label, index) => {
        if (!label.id) {
          label.setAttribute('id', `${input.id || 'umanit-tiptap'}-label${index > 0 ? `-${index}` : ''}`);
        }

        return label.id;
      }).join(' ');

    if (labelledBy) {
      attributes['aria-labelledby'] = labelledBy;
    } else if (input.hasAttribute('aria-label')) {
      attributes['aria-label'] = input.getAttribute('aria-label');
    }

    if (input.hasAttribute('aria-describedby')) {
      attributes['aria-describedby'] = input.getAttribute('aria-describedby');
    }

    // Tells assistive technologies how to open the context menu of a table from the keyboard
    if (this.hasContextMenuTarget) {
      attributes['aria-keyshortcuts'] = 'Shift+F10';
    }

    return attributes;
  }

  /**
   * `setContent` does not emit an update: the textarea, which is what gets submitted, is synchronized by hand.
   *
   * @param {string} html
   */
  #setContent(html) {
    this.#wysiwygEditor.setContent(html);
    this.inputTarget.value = this.#wysiwygEditor.getHTML();
    this.#updateToolbarState();
  }

  /**
   * Compares the stored content with what the editor made of it, and warns when they differ.
   *
   * @param {string} before
   */
  #checkMigration(before) {
    const result = analyzeContent(before, this.#wysiwygEditor.getHTML(), new DOMParser());

    if (!result.changed) {
      return;
    }

    this.#migration = { before, result };

    if (this.hasDiffBannerTarget) {
      const { diffLost = '', diffRewritten = '' } = this.translationsValue;

      this.diffMessageTarget.textContent = result.lost.length > 0
        ? diffLost.replace('{signals}', result.lost.map(({ signal }) => signal).join(', '))
        : diffRewritten;
      this.diffBannerTarget.classList.remove('ut-hidden');
    }
  }

  /**
   * @returns {number} The current height of the editing area, in pixels
   */
  #areaHeight() {
    const area = this.#wysiwygEditor.isSourceMode() ? this.inputTarget : this.editorTarget.parentElement;

    return area.getBoundingClientRect().height;
  }

  /**
   * The height is a custom property of the root: the editing area and the source view both read it.
   *
   * @param {number} height
   */
  #setAreaHeight(height) {
    this.element.style.setProperty('--umanit-tiptap-height', `${Math.max(MIN_HEIGHT, Math.round(height))}px`);
  }

  /**
   * A disabled editor is displayed but cannot be used: the content is read-only, the toolbar and the status bar are
   * inert, and the textarea is disabled so that nothing is submitted, as with any disabled form field. The editing area
   * stays readable and scrollable: like a read-only field, it is reached from the keyboard and tells assistive
   * technologies that it is read-only, so that its content and description are read.
   */
  #applyDisabled() {
    if (!this.#wysiwygEditor) {
      return;
    }

    const disabled = this.disabledValue;
    const editingArea = this.#wysiwygEditor.getEditor().view.dom;

    this.#wysiwygEditor.setEditable(!disabled);

    // `contenteditable="false"` takes the text box out of the tab order and is not announced as such: it stays
    // focusable, which also lets the keyboard scroll it, and says it is read-only
    if (disabled) {
      editingArea.setAttribute('aria-readonly', 'true');
      editingArea.setAttribute('tabindex', '0');
    } else {
      editingArea.removeAttribute('aria-readonly');
      editingArea.removeAttribute('tabindex');
    }
    this.inputTarget.disabled = disabled;
    this.element.classList.toggle('umanit-tiptap--disabled', disabled);

    if (this.hasToolbarTarget) {
      this.toolbarTarget.inert = disabled;
    }

    this.element.querySelector('.umanit-tiptap__statusbar')?.toggleAttribute('inert', disabled);
  }

  #updatePath() {
    if (!this.hasPathTarget || !this.#wysiwygEditor) {
      return;
    }

    this.pathTarget.replaceChildren(...this.#wysiwygEditor.getPath().map((tag) => {
      const item = document.createElement('li');
      item.textContent = tag;

      return item;
    }));
  }

  #updateSourceModeUI(isSourceMode) {
    this.editorTarget.classList.toggle('ut-hidden', isSourceMode);
    this.inputTarget.classList.toggle('ut-hidden', !isSourceMode);
    this.toolbarTarget.classList.toggle('umanit-tiptap__toolbar--disabled', isSourceMode);
    this.editorTarget.parentElement.classList.toggle('ut-hidden', isSourceMode);
  }

  #updateToolbarState() {
    // The tools, and the entries of the dropdowns (a color, a size, a style) which tell when they are active
    const selector = `[data-wysiwyg-tool], [data-${this.identifier}-active-param]`;

    this.toolbarTarget.querySelectorAll(selector).forEach((button) => {
      const param = (name) => parseToolArgs(button.getAttribute(`data-${this.identifier}-${name}-param`));
      const active = isToolActive(this.#wysiwygEditor, param('command'), param('args'), param('active'));

      if (null !== active) {
        button.classList.toggle('active', active);
        // The state is told otherwise than by a color
        button.setAttribute('aria-pressed', String(active));
      }
    });
  }
}
