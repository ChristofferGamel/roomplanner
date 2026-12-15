// Sidepanelet. Bygger alle formularer ud fra planens data, så nye former,
// farver og felter dukker op af sig selv uden at der skal rettes i UI-koden.

import { shapeList, getShape, shapeOutline } from './shapes.js';
import { roomKindList, ROOM_KINDS, roomOutline } from './room.js';
import { stats, itemDef, slugify } from './model.js';
import { pointsAttr, NS, exportPlanSvg } from './render.js';
import { bbox } from './geometry.js';

function h(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (v !== null && v !== undefined && v !== false) node.setAttribute(k, String(v));
  }
  for (const c of [].concat(children)) {
    if (c) node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return node;
}

// Tegner planen uden hjælpelinjer til et PNG og henter den. Rører ikke planens tilstand.
async function downloadPng(store) {
  const rootStyle = window.getComputedStyle(document.documentElement);
  const { markup, width, height } = exportPlanSvg(store, (name) => rootStyle.getPropertyValue('--' + name).trim());
  const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(markup);
  const img = new Image();
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = () => reject(new Error('billedet kunne ikke indlæses'));
    img.src = url;
  });
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d').drawImage(img, 0, 0, width, height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('PNG kunne ikke oprettes');
  const href = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = href;
    a.download = (slugify(store.plan.name || '') || 'plantegning') + '.png';
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }
}

function group(title, body, { open = true, collapsible = false } = {}) {
  if (!collapsible) return h('section', { class: 'group' }, [h('h2', { text: title }), ...[].concat(body)]);
  const d = h('details', { class: 'group collapsible', ...(open ? { open: 'open' } : {}) }, [
    h('summary', { text: title }),
    ...[].concat(body),
  ]);
  return d;
}

function field(label, input, unit) {
  return h('div', { class: 'field' }, [h('label', { text: label, for: input.id || null }), input, unit ? h('span', { class: 'unit', text: unit }) : null]);
}

function numberInput(id, value, opts = {}) {
  return h('input', {
    type: 'number',
    id,
    value: String(value),
    step: opts.step ?? 1,
    min: opts.min ?? null,
    max: opts.max ?? null,
  });
}

function selectInput(id, value, options) {
  const sel = h('select', { id });
  for (const o of options) {
    const opt = h('option', { value: o.value, text: o.label });
    if (String(o.value) === String(value)) opt.selected = true;
    sel.appendChild(opt);
  }
  return sel;
}

function thumbnail(def, colorVar) {
  const pts = shapeOutline(def);
  const b = bbox(pts);
  const pad = Math.max(b.w, b.h) * 0.12;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `${b.x0 - pad} ${b.y0 - pad} ${b.w + pad * 2} ${b.h + pad * 2}`);
  svg.setAttribute('aria-hidden', 'true');
  const poly = document.createElementNS(NS, 'polygon');
  poly.setAttribute('points', pointsAttr(pts));
  poly.setAttribute('fill', colorVar);
  poly.setAttribute('fill-opacity', '0.3');
  poly.setAttribute('stroke', colorVar);
  poly.setAttribute('stroke-width', String(Math.max(b.w, b.h) * 0.05));
  poly.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(poly);
  return svg;
}

export function buildPanel(root, store, actions) {
  let editingCatalogId = null;
  let showJson = false;

  function colorVar(id) {
    return store.plan.palette.find((p) => p.id === id)?.var || store.plan.palette[0].var;
  }

  function refresh() {
    const plan = store.plan;
    root.replaceChildren();
    root.appendChild(group('Møbler — træk ind', [palette(), h('div', { class: 'row' }, [
      h('button', { class: 'btn', type: 'button', text: editingCatalogId === '__new' ? 'Luk formular' : '+ Nyt møbel', onclick: () => {
        editingCatalogId = editingCatalogId === '__new' ? null : '__new';
        refresh();
      } }),
    ]), editingCatalogId ? catalogForm() : null]));

    root.appendChild(group('Valgt møbel', props()));
    root.appendChild(group('Status', statsBlock()));
    root.appendChild(group('Forslag', presets()));
    root.appendChild(group('Visning', viewOptions()));
    root.appendChild(group('Rummet', roomEditor(), { collapsible: true, open: false }));
    root.appendChild(group('Planen som fil', planIo(), { collapsible: true, open: false }));

    void plan;
  }

  /* ------------------------------------------------------------- palette */
  function palette() {
    const list = h('div', { class: 'palette' });
    for (const entry of store.plan.catalog) {
      const btn = h('button', {
        class: 'pal-item',
        type: 'button',
        'data-type': entry.id,
        'aria-label': `Læg ${entry.name} i rummet`,
      });
      btn.appendChild(thumbnail(entry, colorVar(entry.color)));
      btn.appendChild(
        h('span', { class: 'pal-text' }, [
          h('span', { class: 'nm', text: entry.name }),
          h('span', { class: 'dm', text: `${entry.w} × ${entry.h} ${store.plan.unit}` }),
        ])
      );
      btn.addEventListener('pointerdown', (e) => {
        actions.beginPaletteDrag(entry.id, e);
        e.preventDefault();
      });
      btn.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        actions.addAtCenter(entry.id);
        actions.toast(`${entry.name} lagt i rummet`);
      });
      const editBtn = h('button', {
        class: 'pal-edit',
        type: 'button',
        'aria-label': `Rediger målene for ${entry.name}`,
        title: 'Rediger målene',
        text: '✎',
        onclick: () => {
          editingCatalogId = editingCatalogId === entry.id ? null : entry.id;
          refresh();
        },
      });
      list.appendChild(h('div', { class: 'pal-entry' }, [btn, editBtn]));
    }
    return list;
  }

  /* -------------------------------------------------- katalog: nyt / rediger */
  function catalogForm() {
    const isNew = editingCatalogId === '__new';
    const entry = isNew
      ? { name: '', w: 100, h: 60, shape: 'rect', shapeParams: {}, color: store.plan.palette[0].id, back: false }
      : store.catalogById(editingCatalogId);
    if (!entry) return null;

    const nameIn = h('input', { type: 'text', id: 'cat-name', value: entry.name, placeholder: 'fx Reol' });
    const wIn = numberInput('cat-w', entry.w, { min: 0, step: 5 });
    const hIn = numberInput('cat-h', entry.h, { min: 5, step: 5 });
    const shapeIn = selectInput('cat-shape', entry.shape, shapeList().map((s) => ({ value: s.id, label: s.name })));
    const colorIn = selectInput('cat-color', entry.color, store.plan.palette.map((p) => ({ value: p.id, label: p.name })));
    const backIn = h('input', { type: 'checkbox', id: 'cat-back' });
    backIn.checked = Boolean(entry.back);

    const paramBox = h('div', { class: 'params' });
    const paramInputs = new Map();
    function renderParams() {
      paramBox.replaceChildren();
      paramInputs.clear();
      const shape = getShape(shapeIn.value);
      for (const p of shape.params) {
        const input = numberInput(`cat-p-${p.key}`, entry.shapeParams?.[p.key] ?? p.def, { min: p.min, step: p.step ?? 1 });
        paramInputs.set(p.key, input);
        paramBox.appendChild(field(p.label, input, store.plan.unit));
      }
      const supportsBack = typeof shape.backs === 'function';
      backRow.hidden = !supportsBack;
    }
    const backRow = h('div', { class: 'field' }, [h('label', { text: 'Ryglæn', for: 'cat-back' }), backIn]);
    shapeIn.addEventListener('change', renderParams);

    const submit = () => {
      const name = nameIn.value.trim();
      if (!name) {
        actions.toast('Møblet skal have et navn');
        nameIn.focus();
        return;
      }
      const shapeParams = {};
      for (const [k, input] of paramInputs) shapeParams[k] = Number(input.value);
      const payload = {
        name,
        w: Number(wIn.value),
        h: Number(hIn.value),
        shape: shapeIn.value,
        shapeParams,
        color: colorIn.value,
        back: backIn.checked,
      };
      if (wIn.value.trim() === '' || !(Number.isFinite(payload.w) && payload.w >= 0) || !(Number.isFinite(payload.h) && payload.h > 0)) {
        actions.toast('Bredde skal være 0 eller mere, og dybde skal være større end 0');
        return;
      }
      let id;
      store.snapshot();
      try {
        if (isNew) id = store.addCatalogEntry(payload);
        else store.updateCatalogEntry(editingCatalogId, payload);
      } catch (err) {
        store.dropSnapshot();
        actions.toast(err.message || 'Ugyldige mål');
        return;
      }
      if (isNew) {
        actions.toast(`${name} tilføjet til listen`);
        editingCatalogId = null;
        store.persist();
        refresh();
        actions.redraw();
        return id;
      }
      actions.toast(`${name} opdateret`);
      editingCatalogId = null;
      store.persist();
      refresh();
      actions.redraw();
    };

    const form = h('div', { class: 'card form' }, [
      h('h3', { text: isNew ? 'Nyt møbel' : `Rediger ${entry.name}` }),
      field('Navn', nameIn),
      field('Bredde', wIn, store.plan.unit),
      field('Dybde', hIn, store.plan.unit),
      field('Form', shapeIn),
      paramBox,
      backRow,
      field('Farve', colorIn),
      h('div', { class: 'row' }, [
        h('button', { class: 'btn primary', type: 'button', text: isNew ? 'Tilføj' : 'Gem', onclick: submit }),
        h('button', { class: 'btn', type: 'button', text: 'Fortryd', onclick: () => { editingCatalogId = null; refresh(); } }),
        isNew
          ? null
          : h('button', {
              class: 'btn warn',
              type: 'button',
              text: 'Slet fra listen',
              onclick: () => {
                if (!store.canRemoveCatalogEntry(editingCatalogId)) {
                  actions.toast('Mindst ét møbel skal blive i listen');
                  return;
                }
                store.snapshot();
                const removed = store.removeCatalogEntry(editingCatalogId);
                editingCatalogId = null;
                store.persist();
                refresh();
                actions.redraw();
                actions.toast(removed ? `Slettet — fjernede også ${removed} i planen` : 'Slettet fra listen');
              },
            }),
      ]),
    ]);
    renderParams();
    return form;
  }

  /* ------------------------------------------------------- valgt møbel */
  function props() {
    const item = store.selected;
    if (!item) return h('div', { class: 'card' }, [h('p', { class: 'empty', text: 'Ingen valgt. Klik på et møbel i planen.' })]);
    const def = itemDef(store.plan, item);
    const unit = store.plan.unit;

    const wIn = numberInput('p-w', def.w, { min: 5, step: 5 });
    const hIn = numberInput('p-h', def.h, { min: 5, step: 5 });
    if (def.w === 0) wIn.disabled = true; // streg: bredden kan ikke overstyres
    const rot = h('input', { type: 'range', id: 'p-r', min: 0, max: 355, step: 5, value: String(Math.round(item.rot)) });
    const rotVal = h('span', { class: 'unit num', text: `${Math.round(item.rot)}°` });

    wIn.addEventListener('change', () => {
      store.snapshot();
      item.w = Number(wIn.value);
      store.persist();
      actions.redraw();
      refresh();
    });
    hIn.addEventListener('change', () => {
      store.snapshot();
      item.h = Number(hIn.value);
      store.persist();
      actions.redraw();
      refresh();
    });
    // Én drejning (input... change) er ét fortryd-trin
    let startRot = null;
    rot.addEventListener('input', () => {
      if (startRot === null) {
        startRot = item.rot;
        store.snapshot();
      }
      item.rot = Number(rot.value);
      rotVal.textContent = `${rot.value}°`;
      actions.redraw({ light: true });
    });
    rot.addEventListener('change', () => {
      const next = Number(rot.value);
      if (startRot === null) {
        // ændring uden forudgående input (fx tastatur)
        if (next !== item.rot) {
          store.snapshot();
          item.rot = next;
          rotVal.textContent = `${rot.value}°`;
        }
      } else {
        if (next === startRot) store.dropSnapshot();
        startRot = null;
      }
      store.persist();
      actions.redraw();
    });

    return h('div', { class: 'card' }, [
      h('h3', { text: def.name }),
      h('p', { class: 'sub', text: `${def.w} × ${def.h} ${unit} · ${getShape(def.shape).name}` }),
      field('Bredde', wIn, unit),
      field('Dybde', hIn, unit),
      h('div', { class: 'field' }, [h('label', { text: 'Drejning', for: 'p-r' }), rot, rotVal]),
      h('div', { class: 'row' }, [
        h('button', { class: 'btn', type: 'button', text: 'Drej 90°', onclick: () => {
          store.snapshot();
          item.rot = (item.rot + 90) % 360;
          store.persist();
          actions.redraw();
          refresh();
        } }),
        h('button', { class: 'btn', type: 'button', text: 'Dubler', onclick: () => {
          store.snapshot();
          const copy = store.addItem(item.type, item.x + 30, item.y + 30, item.rot, { ...(item.w != null ? { w: item.w } : {}), ...(item.h != null ? { h: item.h } : {}) });
          store.select(copy.id);
          store.persist();
          actions.redraw();
          refresh();
        } }),
        h('button', { class: 'btn warn', type: 'button', text: 'Slet', onclick: () => {
          store.snapshot();
          store.removeItem(item.id);
          store.persist();
          actions.redraw();
          refresh();
        } }),
        h('button', { class: 'btn', type: 'button', text: 'Nulstil mål', onclick: () => {
          store.snapshot();
          delete item.w;
          delete item.h;
          store.persist();
          actions.redraw();
          refresh();
        } }),
      ]),
    ]);
  }

  /* ----------------------------------------------------------- status */
  function statsBlock() {
    const s = stats(store.plan, store.items);
    const dl = h('dl', { class: 'stats' });
    const stat = (label, value, cls) =>
      h('div', { class: 'stat' }, [h('dt', { text: label }), h('dd', { class: cls || '', text: value })]);
    dl.append(
      stat('Møbler', String(s.count)),
      stat('Fri gulvplads', `${s.free.toFixed(1).replace('.', ',')} m²`),
      stat('Møbelareal', `${s.used.toFixed(1).replace('.', ',')} m²`),
      stat('Konflikter', s.conflicts ? `${s.conflicts} møbler` : 'ingen', s.conflicts ? 'bad' : 'ok')
    );
    return [dl, h('p', { class: 'foot', text: `Rummet er ${s.area.toFixed(1).replace('.', ',')} m².` })];
  }

  /* ---------------------------------------------------------- forslag */
  function presets() {
    const rows = h('div', { class: 'row' });
    for (const p of store.plan.presets) {
      rows.appendChild(
        h('button', {
          class: 'btn',
          type: 'button',
          title: p.note || '',
          text: `${p.id.length <= 2 ? `${p.id} · ` : ''}${p.name}`,
          onclick: () => {
            store.snapshot();
            store.loadPreset(p.id);
            store.persist();
            actions.redraw();
            refresh();
            actions.toast(`${p.name} indlæst`);
          },
        })
      );
    }
    rows.appendChild(
      h('button', {
        class: 'btn warn',
        type: 'button',
        text: 'Tøm rummet',
        onclick: () => {
          store.snapshot();
          store.state.items = [];
          store.select(null);
          store.persist();
          actions.redraw();
          refresh();
        },
      })
    );

    const nameIn = h('input', { type: 'text', id: 'preset-name', placeholder: 'Navn på forslag' });
    const save = h('button', {
      class: 'btn primary',
      type: 'button',
      text: 'Gem nuværende',
      onclick: () => {
        const name = nameIn.value.trim();
        if (!name) {
          actions.toast('Giv forslaget et navn');
          nameIn.focus();
          return;
        }
        store.snapshot();
        store.savePreset(name);
        store.persist();
        refresh();
        actions.toast(`"${name}" gemt`);
      },
    });

    const del = h('div', { class: 'row', style: 'margin-top:8px' });
    for (const p of store.plan.presets) {
      del.appendChild(
        h('button', {
          class: 'btn tiny warn',
          type: 'button',
          title: `Slet forslaget "${p.name}"`,
          text: `✕ ${p.name}`,
          onclick: () => {
            store.snapshot();
            store.removePreset(p.id);
            store.persist();
            refresh();
          },
        })
      );
    }

    return [rows, h('div', { class: 'field', style: 'margin-top:12px' }, [nameIn, save]), del];
  }

  /* ---------------------------------------------------------- visning */
  function viewOptions() {
    const view = store.state.view;
    const box = h('div', { class: 'checks' });
    const toggle = (key, label) => {
      const input = h('input', { type: 'checkbox', id: `view-${key}` });
      input.checked = view[key];
      input.addEventListener('change', () => {
        view[key] = input.checked;
        actions.redraw();
      });
      return h('label', {}, [input, document.createTextNode(' ' + label)]);
    };
    box.append(
      toggle('grid', `${store.plan.settings.grid} ${store.plan.unit} net`),
      toggle('dims', 'Afstand til væg på valgt møbel'),
      toggle('clearance', `${store.plan.settings.clearance} ${store.plan.unit} frizone om valgt møbel`),
      toggle('snap', 'Snap til vægge og møbler')
    );
    const buttons = h('div', { class: 'row', style: 'margin-top:12px' }, [
      h('button', {
        class: 'btn',
        type: 'button',
        text: 'Fortryd',
        disabled: store.canUndo() ? null : 'disabled',
        onclick: () => {
          store.undo();
          actions.redraw();
          refresh();
        },
      }),
      h('button', { class: 'btn', type: 'button', text: 'Print / PDF', onclick: () => window.print() }),
      h('button', {
        class: 'btn',
        type: 'button',
        text: 'Hent PNG',
        onclick: () => {
          downloadPng(store).catch(() => actions.toast('Kunne ikke hente PNG — prøv igen'));
        },
      }),
    ]);
    return [box, buttons];
  }

  /* ------------------------------------------------------------ rummet */
  function roomEditor() {
    const shape = store.plan.room.shape;
    const kindIn = selectInput('room-kind', shape.type, roomKindList().map((k) => ({ value: k.id, label: k.name })));
    const fieldsBox = h('div');
    const inputs = new Map();

    function renderFields() {
      fieldsBox.replaceChildren();
      inputs.clear();
      const kind = ROOM_KINDS[kindIn.value] || ROOM_KINDS.rect;
      if (kind.id === 'custom') {
        const current = shape.type === 'custom' ? shape.points : roomOutline(shape);
        const area = h('textarea', {
          id: 'room-points',
          rows: 6,
          spellcheck: 'false',
          text: JSON.stringify(current),
        });
        inputs.set('points', area);
        fieldsBox.appendChild(
          h('div', {}, [
            h('p', { class: 'foot', text: 'Hjørnepunkter med uret, som [[x,y], …]' }),
            area,
          ])
        );
        return;
      }
      for (const f of kind.fields) {
        const value = shape[f.key] ?? f.def;
        const input = f.choices
          ? selectInput(`room-${f.key}`, value, f.choices)
          : numberInput(`room-${f.key}`, value, { min: 1, step: 5 });
        inputs.set(f.key, input);
        fieldsBox.appendChild(field(f.label, input, f.choices ? null : store.plan.unit));
      }
    }
    kindIn.addEventListener('change', renderFields);
    renderFields();

    const apply = h('button', {
      class: 'btn primary',
      type: 'button',
      text: 'Anvend',
      onclick: () => {
        const type = kindIn.value;
        let next;
        try {
          if (type === 'custom') {
            const parsed = JSON.parse(inputs.get('points').value);
            next = { type: 'custom', points: parsed };
          } else {
            next = { type };
            for (const [k, input] of inputs) next[k] = input.tagName === 'SELECT' ? input.value : Number(input.value);
          }
          store.snapshot();
          store.setRoomShape(next);
        } catch (err) {
          actions.toast(err.message || 'Kunne ikke læse rumformen');
          store.dropSnapshot();
          return;
        }
        store.persist();
        actions.redraw();
        refresh();
        actions.toast('Rummet opdateret');
      },
    });

    return [
      h('div', { class: 'card' }, [field('Form', kindIn), fieldsBox, h('div', { class: 'row' }, [apply])]),
      featureEditor(),
    ];
  }

  function featureEditor() {
    const box = h('div', { class: 'card' }, [h('h3', { text: 'Markeringer på væggen' })]);
    store.plan.room.features.forEach((f, i) => {
      const label = h('input', { type: 'text', value: f.label, id: `feat-label-${i}` });
      const x = numberInput(`feat-x-${i}`, f.x, { step: 5 });
      const y = numberInput(`feat-y-${i}`, f.y, { step: 5 });
      const len = numberInput(`feat-len-${i}`, f.length, { step: 5, min: 1 });
      const orient = selectInput(`feat-o-${i}`, f.orientation, [
        { value: 'h', label: 'Vandret' },
        { value: 'v', label: 'Lodret' },
      ]);
      const reset = () => {
        const cur = store.plan.room.features[i];
        if (!cur) return;
        label.value = cur.label;
        x.value = cur.x;
        y.value = cur.y;
        len.value = cur.length;
        orient.value = cur.orientation;
      };
      const commit = () => {
        const blank = (v) => String(v).trim() === '';
        const nx = Number(x.value);
        const ny = Number(y.value);
        const nl = Number(len.value);
        if (blank(x.value) || blank(y.value) || !Number.isFinite(nx) || !Number.isFinite(ny)) {
          actions.toast('x og y skal være tal');
          reset();
          return;
        }
        if (blank(len.value) || !Number.isFinite(nl) || nl <= 0) {
          actions.toast('Længden skal være et tal større end 0');
          reset();
          return;
        }
        try {
          store.snapshot();
          const next = store.plan.room.features.map((other, j) =>
            j === i ? { ...other, label: label.value, x: nx, y: ny, length: nl, orientation: orient.value } : other
          );
          store.setFeatures(next);
        } catch (err) {
          actions.toast(err.message || 'Ugyldig markering');
          store.dropSnapshot();
          reset();
          return;
        }
        store.persist();
        actions.redraw();
      };
      for (const input of [label, x, y, len, orient]) input.addEventListener('change', commit);
      box.appendChild(
        h('div', { class: 'feature' }, [
          field('Tekst', label),
          field('x', x, store.plan.unit),
          field('y', y, store.plan.unit),
          field('Længde', len, store.plan.unit),
          field('Retning', orient),
          h('div', { class: 'row' }, [
            h('button', {
              class: 'btn tiny warn',
              type: 'button',
              text: 'Fjern',
              onclick: () => {
                store.snapshot();
                store.setFeatures(store.plan.room.features.filter((_, j) => j !== i));
                store.persist();
                actions.redraw();
                refresh();
              },
            }),
          ]),
        ])
      );
    });
    box.appendChild(
      h('div', { class: 'row' }, [
        h('button', {
          class: 'btn',
          type: 'button',
          text: '+ Tilføj markering',
          onclick: () => {
            const b = bbox(roomOutline(store.plan.room.shape));
            store.snapshot();
            store.setFeatures([
              ...store.plan.room.features,
              { id: `feature-${Date.now()}`, label: 'Ny', x: b.x0 + b.w / 3, y: b.y0, length: Math.round(b.w / 5), orientation: 'h' },
            ]);
            store.persist();
            actions.redraw();
            refresh();
          },
        }),
      ])
    );
    return box;
  }

  /* -------------------------------------------------------- import/eksport */
  function planIo() {
    const jsonBox = h('textarea', { rows: 10, spellcheck: 'false', readonly: 'readonly' });
    if (showJson) jsonBox.value = JSON.stringify(store.exportPlan(), null, 2);

    const fileInput = h('input', { type: 'file', accept: 'application/json', id: 'plan-file', style: 'display:none' });
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      try {
        const raw = JSON.parse(await file.text());
        store.snapshot();
        try {
          store.importPlan(raw);
        } catch (e) {
          store.dropSnapshot();
          throw e;
        }
        store.persist();
        actions.redraw();
        refresh();
        actions.toast(`"${store.plan.name}" indlæst`);
      } catch (err) {
        actions.toast(err.message || 'Filen kunne ikke læses');
      }
      fileInput.value = '';
    });

    return [
      h('p', { class: 'foot', text: 'Hele planen — rum, møbelliste, forslag og den aktuelle opstilling — kan gemmes som én JSON-fil og læses ind igen.' }),
      h('div', { class: 'row' }, [
        h('button', {
          class: 'btn',
          type: 'button',
          text: 'Hent som JSON',
          onclick: () => {
            const blob = new Blob([JSON.stringify(store.exportPlan(), null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = h('a', { href: url, download: `${slugify(store.plan.name)}.json` });
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          },
        }),
        h('button', { class: 'btn', type: 'button', text: 'Indlæs JSON', onclick: () => fileInput.click() }),
        h('button', {
          class: 'btn',
          type: 'button',
          text: showJson ? 'Skjul JSON' : 'Vis JSON',
          onclick: () => {
            showJson = !showJson;
            refresh();
          },
        }),
        h('button', {
          class: 'btn warn',
          type: 'button',
          text: 'Nulstil til standard',
          onclick: () => {
            store.snapshot();
            actions.resetToDefault();
            refresh();
            actions.toast('Standardplanen er gendannet');
          },
        }),
      ]),
      fileInput,
      showJson ? jsonBox : null,
    ];
  }

  refresh();
  return { refresh };
}
