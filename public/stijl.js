// Tijdelijke schakelaar voor de nieuwe stijl (stijl.css): ?stijl=nieuw zet hem aan, ?stijl=oud weer uit.
// Hij blijft aan zolang het tabblad open is, ook na inloggen via Discogs.
{
  let style = new URLSearchParams(location.search).get("stijl");
  try {
    if (style) sessionStorage.setItem("stijl", style);
    else style = sessionStorage.getItem("stijl");
  } catch { /* zonder opslag geldt alleen het adres */ }
  if (style === "nieuw") {
    document.documentElement.dataset.stijl = "nieuw";
    document.querySelector("meta[name=theme-color]").content = "#e4e5e5";
  }
}
