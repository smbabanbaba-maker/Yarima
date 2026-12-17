const THEME_KEY='yr_appearance';
export function readTheme() {
  try {const value=localStorage.getItem(THEME_KEY);if(value==='dark'||value==='light')return value;}catch{}
  return 'light';
}
export function saveTheme(theme) {
  try {if(theme==='light'||theme==='dark')localStorage.setItem(THEME_KEY,theme);}catch{}
}
