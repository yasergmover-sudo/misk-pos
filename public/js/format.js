'use strict';

// أرقام عربية بفواصل (٬ ٫) جوه نص RTL بتتقلب. أي رقم بيتلف في <bdi> عشان يفضل LTR معزول.
const NUM_RE = /[\u0660-\u0669\u06F0-\u06F9\d][\u0660-\u0669\u06F0-\u06F9\d\u066B\u066C.,٬٫]*/;

export function fixNumbers(root) {
  if (!root) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue || !NUM_RE.test(node.nodeValue)) return NodeFilter.FILTER_REJECT;
      const parent = node.parentElement;
      if (!parent || parent.closest('bdi, .num, script, style, textarea, input')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    }
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const parts = node.nodeValue.split(/([\u0660-\u0669\u06F0-\u06F9\d][\u0660-\u0669\u06F0-\u06F9\d\u066B\u066C.,٬٫]*)/);
    if (parts.length < 3) continue;
    const frag = document.createDocumentFragment();
    for (const part of parts) {
      if (!part) continue;
      if (NUM_RE.test(part) && /^[\u0660-\u0669\u06F0-\u06F9\d]/.test(part)) {
        const bdi = document.createElement('bdi');
        bdi.className = 'num';
        bdi.setAttribute('dir', 'ltr');
        bdi.textContent = part;
        frag.appendChild(bdi);
      } else {
        frag.appendChild(document.createTextNode(part));
      }
    }
    node.parentNode.replaceChild(frag, node);
  }
}
