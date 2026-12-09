# Harmony Repair

Portail de direction pour le garage Harmony Repair, sur serveur GTA V RP. Le tableau de bord donne l’effectif et les rappels des dossiers. La page Employés centralise les informations et pièces du personnel. L’onglet Contrats suit les entreprises, familles et groupes ainsi que leurs prestations autorisées. L’onglet Accès permet à l’admin principal d’autoriser ou retirer des comptes Discord.

## Organisation du projet

```text
/
├── index.html, styles.css          Accueil et styles partagés
├── assets/                         Logo, navigation et synchronisation du site
├── login/                          Connexion Discord
├── management/                     Tableau de bord et gestion du personnel
├── employees/                      Registre des employés
├── contracts/                      Contrats partenaires et recherche de prestations
├── invoices/                       Préparation et export local des factures PDF
├── services/                       Déclaration des prestations utilisées
├── statistics/                     Statistiques par contrat et mécanicien
├── permissions/                    Permissions par grade et par action
├── directors/                      Gestion des accès administrateurs
├── api/
│   ├── auth/                       Début/retour de session Discord
│   └── management/                 Routes API protégées par domaine
└── lib/server/                     Auth, règles métier, stockage privé et validations
```

Les pages sont séparées par fonction, l’API porte les frontières d’accès, et `lib/server/` regroupe les traitements partagés. Les secrets et fichiers de configuration locaux sont exclus du dépôt par `.gitignore`; les secrets de production restent dans les variables d’environnement Vercel.

L’onglet Factures propose les tarifs du garage et des lignes personnalisées. Les montants, notes et coordonnées sont utilisés uniquement dans le navigateur ; aucune facture n’est envoyée au serveur ni enregistrée dans le stockage. Le PDF utilise jsPDF, servi depuis `assets/vendor/` et maintenu à la version corrigée 4.2.1.

## Configuration Discord

Dans le portail développeur Discord, vérifie que le redirect OAuth exact est configuré :
https://harmony-repair.vercel.app/api/auth/callback/discord

Les variables Production attendues dans Vercel :
- AUTH_DISCORD_ID : identifiant de l’application Discord
- AUTH_DISCORD_SECRET : secret OAuth Discord
- AUTH_SECRET : secret aléatoire d’au moins 32 caractères
- HARMONY_ADMIN_IDS : identifiant Discord de l’admin principal, séparés par des virgules en cas de plusieurs admins principaux
- HARMONY_OWNER_ID : identifiant Discord de l’owner du site (facultatif, l’identifiant confirmé du propriétaire sert de valeur de démarrage)

L’admin principal peut ensuite ajouter les autres comptes via /directors/. Les documents, contrats et listes d’accès sont stockés dans le Blob privé harmony-rp-private-documents. Vercel fournit BLOB_READ_WRITE_TOKEN lorsque le magasin est connecté au projet.

## Rôles et permissions

Un employé dont la fiche contient son identifiant Discord peut se connecter avec Discord sans être ajouté une deuxième fois dans la liste des directeurs. Ses droits de consultation et d’action sont déterminés par son grade dans le garage. L’owner, le Patron et la Co-patronne peuvent régler les accès depuis l’onglet Permissions; les API appliquent ces règles côté serveur à chaque lecture ou modification. Les permissions sont enregistrées dans le Blob privé. L’onglet Permissions est réservé à ces trois profils et l’onglet Accès reste réservé aux admins principaux configurés dans Vercel.

## Accès et documents

L’API vérifie la session Discord et le rôle sur le serveur avant chaque opération. Les écritures vérifient l’origine de la requête. Les documents sont vérifiés par signature de fichier, limités à 4 Mo par document, stockés en privé et téléchargés en pièce jointe. Formats acceptés : PDF, JPG, PNG et WebP.

Ces dossiers sont prévus pour des documents fictifs de personnages RP. Évite d’y déposer de vrais documents personnels.

## Rotation des identifiants

Si un secret Discord a été partagé dans une conversation, régénère-le dans le portail développeur Discord puis remplace AUTH_DISCORD_SECRET directement dans Vercel. Ne l’ajoute jamais au dépôt ni à une variable exposée au navigateur.

## Protection Vercel

La protection Vercel Authentication est indépendante de la connexion Discord et peut exiger un compte Vercel avant de montrer la page. Elle est conservée tant qu’un administrateur n’a pas demandé explicitement de l’enlever pour la production.
# Automatic site synchronization

All management pages load `assets/site-sync.js`. It broadcasts successful mutations to other open tabs and dispatches `harmony:refresh` after mutations, tab focus, and periodic synchronization. Pages that display API-backed records should subscribe to that event and reload their data, while skipping refreshes when a form or modal has unsaved input. Add the same script to future management tabs and register their page-specific refresh handler.
