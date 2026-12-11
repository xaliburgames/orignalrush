# Orignal Rush — site web

Site statique servi par un Worker Cloudflare (`orignal-rush`).

Fichiers :
- `index.html` : page d'accueil FR/EN (bouton de langue), dessins en SVG
- `confidentialite.html` : politique de confidentialité (exigée par Google Play / App Store)
- `jouer/` : page « bientôt » ; devient le jeu quand `ORIGNAL RUSH\html5-export\` existe (voir plus bas)
- icônes et `og-image.jpg` : dessinées par `ORIGNAL RUSH\design\tools\gen_site.py` ; à remplacer par l'art Gemini quand il sera prêt

Pour refaire la page et les icônes après une modification du script :
`python "..\ORIGNAL RUSH\design\tools\gen_site.py" "."`

## Publier
Lancer `publier-orignal-rush.bat` (dossier GAMEMAKER, à côté des autres `publier-*.bat`) : GitHub puis Cloudflare. Pour une mise à jour, relancer.

## Mettre le jeu jouable dans le navigateur
1. GameMaker : Build > Create Executable, cible HTML5.
2. Mettre le contenu (index.html + html5game/…) dans `ORIGNAL RUSH\html5-export\`.
3. Relancer `publier-orignal-rush.bat` : le dossier est copié dans `jouer/`.
