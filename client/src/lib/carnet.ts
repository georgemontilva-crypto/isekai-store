import QRCode from "qrcode";

/** PNG del carnet listo para imprimir: QR, nombre y marca del Guild */
export async function descargarCarnet(url: string, nombre: string) {
  const qr = await QRCode.toDataURL(url, { width: 900, margin: 2, errorCorrectionLevel: "M" });
  const img = new Image();
  await new Promise<void>((ok, mal) => { img.onload = () => ok(); img.onerror = () => mal(new Error("qr")); img.src = qr; });
  const c = document.createElement("canvas");
  c.width = 1000; c.height = 1220;
  const x = c.getContext("2d")!;
  x.fillStyle = "#ffffff"; x.fillRect(0, 0, c.width, c.height);
  x.fillStyle = "#c20065"; x.font = "bold 44px system-ui, sans-serif"; x.textAlign = "center";
  x.fillText("ISEKAI COSPLAY GUILD", 500, 90);
  x.drawImage(img, 50, 120, 900, 900);
  x.fillStyle = "#0b0a10"; x.font = "bold 62px system-ui, sans-serif";
  x.fillText(nombre.slice(0, 26), 500, 1110);
  x.fillStyle = "#57526a"; x.font = "34px system-ui, sans-serif";
  x.fillText("Carnet oficial · isekaiworld.co", 500, 1170);
  const a = document.createElement("a");
  a.href = c.toDataURL("image/png");
  a.download = `carnet-${nombre.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "guild"}.png`;
  a.click();
}

