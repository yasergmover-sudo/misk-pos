'use strict';

export async function mount(container, state) {
  container.innerHTML = `
    <section class="page-placeholder">
      <p>الصفحة دي لسه مش متاحة.</p>
    </section>
  `;
}

export function unmount() {}
