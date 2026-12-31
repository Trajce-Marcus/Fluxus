// A library's stylesheet taken as text (Vite's `?inline`), so that it goes in
// with the component's own css and reaches the Console's shadow root.
declare module '*.css?inline' {
  const css: string;
  export default css;
}
