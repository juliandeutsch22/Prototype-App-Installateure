import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import zeigegeraet from './postcss.zeigegeraet.js';

export default {
  // `zeigegeraet` zuletzt: es sieht die fertigen Regeln, auch die aus `@layer components`.
  plugins: [tailwindcss(), autoprefixer(), zeigegeraet()],
};
