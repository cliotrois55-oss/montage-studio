# Montage Studio

Un éditeur vidéo qui tourne entièrement dans le navigateur, pensé pour monter des Reels Instagram : couper les rushs, enregistrer sa voix off, ajouter des titres et des sous-titres automatiques, puis exporter un MP4 prêt à publier.

**Ouvrir l'application : https://cliotrois55-oss.github.io/montage-studio/**

Tes vidéos ne quittent jamais ton ordinateur : rien n'est envoyé en ligne. Tout est enregistré automatiquement dans le navigateur.

## Mode d'emploi en 5 étapes

1. **Crée un projet et ajoute tes vidéos.** Ouvre le lien ci-dessus dans Google Chrome, clique sur « Créer un projet », puis glisse tes vidéos dans la colonne « Médias » (ou clique sur « Importer »). Elles se mettent bout à bout dans la timeline, en bas. Les photos et presque tous les formats de vidéo et de son sont acceptés. Tu peux aussi y glisser une musique : elle se place sur la piste « Musique », à 35 % du volume, et s'arrête en fondu à la fin de la vidéo.
2. **Coupe ce que tu ne veux pas garder.** Clique dans la timeline pour placer le trait doré (la tête de lecture), puis clique sur « Couper » ou appuie sur la touche **S**. Clique sur le morceau en trop et appuie sur **Suppr**. Pour raccourcir le début ou la fin d'un clip, tire sur son bord. Pour changer l'ordre, glisse un clip à un autre endroit. Une erreur ? **Ctrl+Z** (ou **Cmd+Z** sur Mac).
3. **Enregistre ta voix.** Place la tête de lecture là où tu veux commencer à parler, clique sur le bouton rouge « Enregistrer la voix », attends le 3-2-1 et parle pendant que la vidéo défile. Clique sur le carré pour arrêter, puis « Réécouter », « Refaire » ou « Garder ». Tu peux faire plusieurs prises : chacune devient un clip que tu peux déplacer.
4. **Ajoute un titre et les sous-titres.** Onglet « Textes » : choisis Titre, Bandeau ou Verset, écris ton texte, puis glisse-le dans l'image pour le placer. Onglet « Sous-titres » : clique sur « Créer les sous-titres » (la première fois, le module se télécharge, environ 250 Mo). Relis-les : clique sur « Aller » pour entendre le passage et corrige le texte si besoin.
5. **Exporte la vidéo.** Clique sur « Exporter la vidéo » en haut à droite, attends la fin (garde l'onglet ouvert), puis « Télécharger la vidéo ». Envoie le fichier sur ton téléphone (AirDrop, WhatsApp à toi-même, Google Drive…) et publie-le sur Instagram.

### Pour aller plus loin

Le **clic droit** sur un clip (ou un **appui long** sur téléphone) montre ce qu'on peut en faire.

- **Gagner du temps** : « Retirer les silences » (onglet Réglages), ou marque un passage avec **I** et **O** puis **Maj + Suppr**.
- **Image** : clique sur un clip, puis règle la transition, les couleurs, la vitesse, le mouvement ou la stabilisation dans « Réglages ». Pour poser une photo ou une vidéo par-dessus, ouvre « … » à côté du média.
- **Son** : voix studio, volume égalisé, musique qui baisse quand tu parles et bruitages, dans « Réglages » quand aucun clip n'est sélectionné.
- **Sous-titres** : mots importants en couleur, traduction français/anglais (à relire, surtout les versets), import d'un fichier .srt.
- **Réutiliser** : dans la liste des projets, « … » permet de dupliquer, d'en faire un modèle ou de sauvegarder dans un fichier `.montage` à ouvrir sur un autre appareil.
- **Exporter** : vidéo de 720p à 4K, couverture avec titre, ou son seul en MP3.

### Raccourcis clavier

| Touche | Action |
| --- | --- |
| Espace | Lecture / pause |
| J, K, L | Lire en arrière, pause, lire (appuie plusieurs fois sur L ou J pour accélérer) |
| ← / → | Une image en arrière / en avant |
| Maj + ← / → | Une seconde en arrière / en avant |
| S | Couper à la tête de lecture |
| Suppr | Supprimer le clip sélectionné |
| Ctrl/Cmd + D | Dupliquer le clip sélectionné |
| Ctrl/Cmd + C, X, V | Copier, couper, coller |
| Ctrl/Cmd + A | Tout sélectionner (Maj + clic : en sélectionner plusieurs) |
| M | Poser ou retirer un repère |
| I, O puis Maj + Suppr | Début et fin d'un passage, puis le retirer |
| Ctrl/Cmd + Z | Annuler |
| Ctrl/Cmd + Maj + Z | Rétablir |

## Navigateurs et limites

- **Recommandé : Google Chrome ou Microsoft Edge récents, sur ordinateur.** Safari 17 et plus fonctionne aussi. Sur téléphone, tout marche mais l'export est plus lent. Sur iPhone, les vidéos de la pellicule s'importent directement (son compris) ; le premier export de la session peut prendre 30 secondes de plus, le temps de charger le moteur audio.
- **Taille des rushs** : l'app est confortable jusqu'à environ 10 minutes de rushs par projet. Les vidéos HEVC d'iPhone que le navigateur ne sait pas lire sont converties à l'import ; cette conversion se fait dans le navigateur et devient lente ou impossible au-delà d'environ 1 Go par fichier (sur iPhone : Réglages › Appareil photo › Formats › « Le plus compatible » évite la conversion).
- **Espace disque** : les rushs sont copiés dans le stockage du navigateur. Supprime les anciens projets depuis la liste pour libérer de la place.
- **Sous-titres** : français ou anglais. La première génération télécharge le modèle Whisper (une connexion internet est nécessaire une seule fois). Compte à peu près la durée de la vidéo pour la transcription sur un ordinateur récent.
- Effacer les données du site dans le navigateur efface aussi les projets : fais une sauvegarde `.montage` de ceux qui comptent.

## Pour les développeurs

Vite, React, TypeScript strict, Zustand. Composition sur canvas partagée entre l'aperçu et l'export, encodage WebCodecs (H.264 + AAC) multiplexé avec mp4-muxer, mixage avec OfflineAudioContext, replis ffmpeg.wasm, sous-titres Whisper via transformers.js dans un Web Worker. Voir [DECISIONS.md](DECISIONS.md).

```bash
npm ci
npm run dev          # serveur de développement
npm run lint         # ESLint, zéro avertissement
npm test             # tests unitaires (Vitest)
npm run fixtures     # vidéos de test (nécessite ffmpeg)
npm run build && npm run test:e2e   # tests de bout en bout (Playwright + Chrome)
```

Le test du vrai modèle Whisper (téléchargement) est facultatif : `REAL_WHISPER=precis npx playwright test whisper-real` (fixture `parole-fr.mp4` à créer avec une voix française). Celui du traducteur : `REAL_TRANSLATE=1 npx playwright test translate-real`.

La CI (GitHub Actions) lance lint, tests unitaires, build et tests de bout en bout, puis déploie sur GitHub Pages seulement si tout est vert.
