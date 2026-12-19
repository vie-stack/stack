// vs: plain-native
// Picking a photo and showing it, on top of the root.
import { isNativeApp } from "@vie-stack/native";
import { pickedUrl, pickMedia } from "@vie-stack/native/pick";

if (isNativeApp())
  pickMedia({ kind: "image" }).then(async (files) => {
    if (files[0]) document.querySelector("img")!.src = await pickedUrl(files[0]);
  });
