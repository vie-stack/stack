// vs: plain-native
// Saving a canvas picture to the photo library on top of the root.
import { isNativeApp } from "@vie-stack/native";
import { saveToPhotos } from "@vie-stack/native/photos";

const canvas = document.querySelector("canvas")!;
if (isNativeApp())
  canvas.toBlob(
    (blob) => blob && saveToPhotos(blob, { album: "Shots" }).then((r) => void (document.title = r.uri ?? "")),
  );
