// How the agent asks the page to open the installation guide, without knowing the page.
let open = () => {};
export const onGuide = (fn) => { open = fn; };
export const askGuide = (words) => open(words);
