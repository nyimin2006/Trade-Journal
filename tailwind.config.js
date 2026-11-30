/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        surface: {
          950: '#070b14',
          900: '#0b1120',
          850: '#111827',
          800: '#161f32',
          700: '#1e293b',
        },
      },
    },
  },
  plugins: [],
};
