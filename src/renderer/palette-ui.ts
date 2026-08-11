import { PALETTE, textColor } from '../shared/constants/palette';

export function renderPaletteButtons(
  container: HTMLElement,
  selectedId: number,
  onSelect: (colorId: number) => void,
  counts?: number[] | null
): void {
  container.innerHTML = '';
  PALETTE.forEach(color => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'palette-button';
    button.dataset.colorId = String(color.id);
    button.textContent = String(color.id);
    button.title = `${color.id} · ${color.name}`;
    button.style.background = color.hex;
    button.style.color = textColor(color.hex);
    if (selectedId === color.id) button.classList.add('selected');
    if (counts && counts[color.id] === 0) button.classList.add('unused');
    button.addEventListener('click', () => onSelect(color.id));
    container.appendChild(button);
  });
}
