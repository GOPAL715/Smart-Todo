export default {
  // Tailwind v4: the PostCSS plugin replaces the v3 `tailwindcss` +
  // `autoprefixer` pair. Vendor prefixing is handled inside v4 itself
  // (via Lightning CSS), so autoprefixer is no longer needed.
  plugins: {
    "@tailwindcss/postcss": {},
  },
};
