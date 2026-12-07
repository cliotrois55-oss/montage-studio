# Décisions prises pendant la construction de la V1

Chaque fois que le cahier des charges laissait un choix ouvert, voici ce qui a été retenu et pourquoi.

## Montage

1. **Piste vidéo magnétique.** Les clips vidéo s'enchaînent toujours sans trou : couper, supprimer, rogner ou réordonner referme automatiquement l'espace. C'est le fonctionnement le plus simple pour des Reels, et on ne peut pas créer d'écran noir par erreur. Les voix, textes et sous-titres, eux, se placent librement.
2. **Une vidéo importée est ajoutée à la fin du montage.** La médiathèque garde le rush : on peut le rajouter avec « + » ou en le glissant sur la piste vidéo, à l'endroit voulu.
3. **Durée minimale d'un clip : 3 images (0,1 s).** En dessous, couper ou rogner est refusé, pour éviter des clips invisibles.
4. **Aimantation** : début, fin, tête de lecture et bords de tous les clips de toutes les pistes, dans un rayon de 8 pixels à l'écran (donc plus précis quand on zoome).
5. **« S » coupe l'élément sélectionné** s'il s'agit d'une voix ou d'un texte sous la tête de lecture, sinon le clip vidéo sous la tête de lecture.
6. **J / K / L** : L lit (appuis répétés : ×2, ×4), K met en pause, J lit en arrière (×1, ×2, ×4, sans le son, image par image).
7. **Les clips qui se chevauchent** sur les pistes voix et textes s'affichent sur des lignes superposées dans la même piste ; ils sont tous joués.
8. **Au doigt**, un premier appui sur un clip le sélectionne seulement ; il faut appuyer une deuxième fois pour le déplacer ou le rogner. Sinon, faire défiler la timeline déplaçait des clips par accident.
9. **Un glisser compte pour une seule étape d'annulation** (déplacement, rognage, recadrage, curseur de volume, saisie d'un texte).

## Audio

10. **Fondus automatiques de 12 ms** au début et à la fin de chaque morceau de son (son d'origine et voix), raccourcis si le morceau est très court. Assez court pour être inaudible, assez long pour supprimer les clics.
11. **Volumes** : un réglage global « Son des vidéos » et un réglage global « Voix off » (0 à 200 %), plus un volume et une coupure par clip vidéo, et un volume par prise de voix.
12. **Pendant l'enregistrement de la voix, le son des vidéos est coupé** pour qu'il ne repasse pas dans le micro. La vidéo défile normalement.
13. **Une prise s'arrête toute seule** à la fin du montage s'il y a des vidéos après le point de départ, sinon au bout de 10 minutes au plus. Une prise de moins de 0,3 s est refusée (« trop courte »).
14. **Le micro choisi est mémorisé** sur l'appareil. Le choix n'apparaît que s'il y a plusieurs micros.

## Image et textes

15. **Recadrage** : à 100 %, la vidéo remplit tout le cadre (comme Instagram). On peut zoomer de 30 % à 400 % (molette, pincement ou curseur) et déplacer l'image en la glissant dans l'aperçu. Le bouton « Remplir le cadre » remet à zéro.
16. **Styles de texte** (trois au départ, voir 55) : *Titre* (grand, crème, ombre douce), *Bandeau* (pastille dorée), *Verset* (encadré sombre ; si le texte a plusieurs lignes, la dernière est la référence biblique, en doré). Espaces insécables de la typographie française (« », ! ? : ;).
17. **Styles de sous-titres** (deux au départ, voir 55) : *Mot surligné* (le mot prononcé est posé sur une pastille dorée) et *Classique* (bande sombre, le mot prononcé en doré). Position réglable en glissant dans l'aperçu ou avec le curseur.
18. **Taille des textes proportionnelle au plus petit côté de l'image** : le rendu est le même en 9:16, 1:1 et 16:9.
19. **Une seule police pour l'interface**, Instrument Sans (variable, auto-hébergée via Fontsource). Les textes incrustés ont cinq autres polices au choix (voir 55). Elle a de vrais chiffres tabulaires pour les timecodes. Inter et Roboto écartés comme demandé.

## Sous-titres automatiques

20. **Modèle par défaut : Whisper small** (`onnx-community/whisper-small_timestamped`, ≈ 250 Mo, téléchargé une fois puis gardé dans le cache du navigateur). Testé sur une voix française : bien plus juste que Whisper base, qui reste proposé en option « Rapide » (≈ 80 Mo).
21. **Détection de la langue faite par Whisper lui-même.** transformers.js ne sait pas détecter la langue : sans langue précisée, il force l'anglais et *traduit* le français. On lit donc la probabilité des jetons `<|fr|>` et `<|en|>` sur les 30 premières secondes, puis on transcrit dans la langue trouvée. Seuls le français et l'anglais sont proposés.
22. **Les morceaux de mots sont recollés** (« aujourd » + « 'hui »), puis groupés par 2 à 6 mots : coupure en fin de phrase, après une virgule (si le groupe a déjà 3 mots), sur un silence de plus de 0,6 s, ou au-delà de 30 caractères. Un mot isolé en fin de groupe est rattaché au précédent ou rééquilibré.
23. **Modifier le texte d'un sous-titre** garde les horaires mot par mot si seuls les accents ou majuscules changent ; sinon les horaires sont répartis selon la longueur des mots. Modifier le début ou la fin remet les mots à l'échelle.
24. **WebGPU si disponible** (encodeur en fp32, décodeur en q4), sinon WebAssembly (q8). Le moteur onnxruntime est auto-hébergé ; seul le modèle vient de Hugging Face.

## Export

25. **Export image par image** avec la même fonction de composition que l'aperçu : 30 i/s, H.264 (profil High) à 10 Mb/s, AAC stéréo 48 kHz à 192 kb/s, MP4 « fast start » (lecture immédiate sur Instagram). Une piste audio est toujours présente, même silencieuse.
26. **Deux replis par ffmpeg.wasm mono-thread** (pas besoin de COOP/COEP ni de coi-serviceworker) :
    - navigateur sans encodeur AAC (Chrome sous Linux, certains Firefox) : la vidéo est encodée par WebCodecs, puis ffmpeg ajoute le son en AAC ;
    - navigateur sans WebCodecs : images JPEG encodées par ffmpeg (libx264) par tranches de 5 s, pour limiter la mémoire, puis assemblées.
27. **ffmpeg.wasm est auto-hébergé** (copié depuis `@ffmpeg/core` au build) et chargé seulement si besoin.
28. **mp4-muxer** est utilisé comme demandé. Son auteur l'a déclaré obsolète au profit de Mediabunny, mais il est stable et fait exactement ce qu'il faut ici.
29. **Fermer l'onglet pendant un export** déclenche l'avertissement du navigateur. Si on ferme quand même, rien n'est perdu côté projet : l'export recommence de zéro la fois suivante.

## Import

30. **Un rush est converti seulement si le navigateur ne sait pas le lire** (souvent le HEVC des iPhone sur Chrome Windows ou Firefox) : MP4 H.264/AAC, au plus 1920 px de côté, qualité CRF 20. La conversion a lieu une seule fois, à l'import, avec progression et bouton Annuler.
31. **Safari sur iPhone ne charge que les métadonnées d'une vidéo** tant qu'elle n'a jamais été lue. Chaque vidéo cachée (import, aperçu, export) est donc « amorcée » par un play() suivi aussitôt de pause(). En mode économie d'énergie, où iOS refuse cette lecture, l'import se contente des métadonnées et l'amorçage est retenté au prochain appui sur l'écran.
32. **Le son des MOV d'iPhone** : Safari ne sait pas décoder le son d'un fichier MOV. Le son AAC est donc extrait directement du conteneur (sans ffmpeg, en ne lisant que les trames audio), recopié tel quel dans un petit MP4 audio, puis décodé. L'amorce de l'encodeur indiquée par la liste d'édition est retirée, pour que le son reste calé sur l'image. Ce chemin sert aussi sur les autres navigateurs : il évite de charger toute la vidéo en mémoire.
33. **Vignettes** : 8 images réparties sur la durée, 120 px de haut. **Forme d'onde** : 20 valeurs par seconde, gardées dans le projet.

## Stockage

34. **Rushs et prises de voix dans OPFS**, sinon dans IndexedDB (Safari ancien, navigation privée). Projet en JSON dans IndexedDB, avec un résumé séparé pour afficher vite la liste.
35. **Sauvegarde automatique** 0,5 s après chaque modification (après la fin d'un glisser), et immédiatement quand l'onglet passe en arrière-plan ou se ferme. Le dernier projet ouvert est rouvert au rechargement.
36. **Une vidéo retirée de la médiathèque reste stockée tant qu'on peut annuler.** Les fichiers qui ne servent plus à aucun projet sont nettoyés au retour à la liste des projets.
37. **L'app demande un stockage « persistant »** pour que le navigateur n'efface pas les rushs quand l'espace manque.

## Interface

38. **Palette** du cahier des charges, gardée telle quelle : fond #1D2230, panneaux #262C3C, séparations #353C4F, texte #ECE8E1, accent doré #E2B45E, rouge #E5484D. Textes secondaires éclaircis (#A3A9B6 et #979EAF) et rouge plus profond (#D13A3F) sous le texte blanc, pour un contraste AA partout. Couleurs de clips : bleu ardoise (vidéo), bordeaux (voix), olive (texte), vert d'eau (sous-titres).
39. **Élément mémorable** : l'enregistrement de la voix. Pastille rouge « Enregistrer la voix » ; pendant la prise, la barre de transport devient rouge, le bouton devient un carré d'arrêt avec un halo qui pulse, le chrono défile, une forme d'onde blanche défile en direct sous l'aperçu et se dessine aussi sur la piste voix ; gros compte à rebours 3-2-1 sur l'aperçu. Le reste de l'interface reste sobre.
40. **Sur téléphone**, les panneaux s'ouvrent par-dessus l'aperçu depuis la barre d'onglets du bas (Médias, Textes, Sous-titres, Réglages). Le bouton d'enregistrement reste toujours visible sous l'aperçu.
41. **Sur ordinateur**, les colonnes et la timeline se redimensionnent à la souris ou au clavier (flèches sur la poignée).
42. **Le site n'envoie rien en ligne.** Seuls téléchargements : le modèle Whisper et, si on s'en sert, le traducteur (Hugging Face), une seule fois chacun.

## Musique (ajout après la V1)

43. **Les sons importés (MP3, M4A, AAC, WAV) vont sur une piste « Musique »**, qui n'apparaît qu'une fois un son importé, pour garder la timeline simple. Le premier morceau commence au début de la vidéo, les suivants à la tête de lecture. Un clip son peut passer de la piste Musique à la piste Voix (et inversement) depuis le panneau Réglages, par exemple pour une voix off enregistrée sur le téléphone : seule la piste Voix sert aux sous-titres « Voix off ».
44. **Volume de la musique à 35 % par défaut** (réglage « Musique » à côté de « Son des vidéos » et « Voix off »), pour rester sous la voix sans réglage.
45. **Un morceau plus long que la vidéo est raccourci à la fin des vidéos**, avec un fondu de sortie de 1,5 s (et une entrée en douceur de 0,3 s). Si la vidéo est rallongée ensuite, on rallonge le morceau avec sa poignée.

## Toutes les options de montage (deuxième ajout)

46. **Tous les nouveaux réglages sont facultatifs dans le projet** : un projet enregistré avant s'ouvre sans conversion.
47. **Formats de fichiers** : ce que le navigateur lit est gardé tel quel, le reste passe une seule fois par ffmpeg.wasm à l'import (AVI, WMV, MPG, WMA, AIFF…). Si seul le son est illisible (AC-3 d'un MKV), l'image n'est pas réencodée. Les photos HEIC sont converties par heic-to, les TIFF par ffmpeg, un GIF animé devient une vidéo.
48. **Formats d'image** : 9:16, 4:5, 3:4, 1:1, 4:3, 16:9 et 21:9. Quand l'image ne remplit pas le cadre, le fond est noir, blanc ou flou.
49. **Une photo dure 4 s avec un zoom lent.** Elle est traitée comme un très long rush : rogner, couper et accélérer marchent comme pour une vidéo.
50. **Les transitions sont à cheval sur la coupe et ne changent pas la durée du montage** : la voix et les sous-titres restent calés. Chaque moitié est limitée à la moitié du clip.
51. **La vitesse (×0,25 à ×4) garde la hauteur de la voix** (étirement WSOLA).
52. **Les couleurs passent par une matrice WebGL**, car Safari sur iPhone n'a pas de filtres de canvas. Repli sur le processeur si WebGL manque.
53. **Son** : la voix studio (souffle réduit, graves nettoyés, compression) est calculée sur l'appareil, sans modèle. La musique baisse sous la parole par défaut dans les nouveaux projets. Un bruit de fond constant n'est pas pris pour de la parole. Le micro est enregistré brut par défaut, sans le traitement du navigateur.
54. **Retirer les silences** : pauses de plus de 0,5 s, avec 0,12 s de marge de chaque côté. Les « euh » sont retirés s'ils apparaissent dans les sous-titres.
55. **Textes** : six styles de texte, six de sous-titres, six polices, couleurs, taille et animations. Les mots importants se choisissent automatiquement ou d'un clic.
56. **Traduction français ↔ anglais sur l'appareil** (opus-mt, phrase par phrase, puis répartie sur les sous-titres). Elle est correcte mais littérale : « I shall not want » devient « je ne veux pas ». L'app invite donc à relire les versets.
57. **Menu du clic droit** sur la timeline et les médias, appui long de 0,5 s au doigt. Sélection multiple avec Maj ou Ctrl/Cmd + clic, ou le bouton de la barre d'outils au doigt.
58. **Les projets dupliqués et les modèles partagent les mêmes rushs**, sans les recopier. Un rush n'est effacé que si aucun projet ne l'utilise. Un modèle ne garde jamais la voix ni les sous-titres ; s'il a un clip de fin, les nouvelles vidéos se placent avant.
59. **Sauvegarde `.montage`** : un seul fichier avec le projet et ses rushs, pour passer d'un appareil à l'autre.
60. **Safari sur iPhone** : trois blocages corrigés. Un fichier relu du stockage n'a pas de type, ce qui ralentit ou empêche sa lecture : il est rétabli. Après une trentaine de déplacements, la vidéo cesse de répondre : elle est recréée. Un déplacement demandé avant le chargement fige l'aperçu : il attend. Dans le simulateur, l'export de 2 s est passé de 121 s à 2 s.
