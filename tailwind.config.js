/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/views/**/*.ejs', './src/utils/viewHelpers.js', './src/models/**/*.js', './src/config/constants.js', './src/config/jobCategories.js', './public/js/**/*.js'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#eef0fb', 100: '#e0e4f6', 200: '#c5cbec', 500: '#3b46a8', 600: '#141b66', 700: '#0f1550', 800: '#0b103d',
        },
        senegal: { green: '#00853f', yellow: '#fdef42', red: '#e31b23' },
        page: '#f5f6fb',
        ink: '#101426',
        line: '#e3e6f2',
        premium: { from: '#ff6a00', to: '#ffa800', line: '#f7c765', soft: '#fff6e6' },
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans Variable"', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'Helvetica Neue', 'Arial', 'sans-serif'],
      },
      boxShadow: { card: '0 1px 2px rgba(16,20,38,0.05), 0 8px 24px rgba(20,27,102,0.07)', btn: '0 6px 16px rgba(20,27,102,0.22)' },
    },
  },
  plugins: [],
};
