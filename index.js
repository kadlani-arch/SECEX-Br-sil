import axios from 'axios';
import * as cheerio from 'cheerio';
import fs from 'fs/promises';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';

const app = express();
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const publicPath = path.join(__dirname, 'public');

// Fonction pour scraper une page de détail
async function scrapeDetailPage(url) {
    try {
        const response = await axios.get(url);
        const $ = cheerio.load(response.data);
        const details = {};

        const mainContainer = $('#parent-fieldname-text');
        let currentSection = null;
        let tempContent = [];

        // Itérer sur tous les enfants du conteneur principal pour détecter les sections
        mainContainer.children().each((i, el) => {
            const element = $(el);

            if (element.is('p.callout')) {
                const title = element.find('strong').text().trim();
                if (title) {
                    // Si on a déjà du contenu pour la section précédente, on l'ajoute
                    if (currentSection && tempContent.length > 0) {
                        details[currentSection] = tempContent;
                    }
                    // On commence une nouvelle section
                    currentSection = title;
                    tempContent = [];
                }
            } else if (currentSection) {
                // On est dans une section, on continue de collecter le contenu
                if (currentSection === 'Informações gerais sobre a investigação de defesa comercial' || currentSection === 'Processos') {
                    if (element.is('ul')) {
                        const items = element.find('li').map((_, li) => $(li).text().trim()).get();
                        tempContent.push(...items);
                    }
                } else if (currentSection === 'Documentos públicos da investigação') {
                    // Nouvelle logique pour gérer les documents publics avec texte et lien
                    if (element.is('p') || element.is('ul')) {
                        element.find('li').each((_, li) => {
                            const linkElement = $(li).find('a').first();
                            const linkUrl = linkElement.attr('href');
                            // On récupère le texte complet du li
                            const fullText = $(li).text().trim();
                            
                            const item = {
                                text: fullText,
                                url: linkUrl ? (linkUrl.startsWith('http') ? linkUrl : `https://www.gov.br${linkUrl}`) : null
                            };
                            tempContent.push(item);
                        });
                    }
                } else if (currentSection === 'Resumos do caso' || currentSection === 'Questionários' || currentSection === 'Prazo para resposta aos questionários') {
                    if (element.is('ul')) {
                        const items = element.find('li').map((_, li) => {
                            const linkElement = $(li).find('a').first();
                            if (linkElement.length) {
                                return {
                                    text: linkElement.text().trim(),
                                    url: linkElement.attr('href').startsWith('http') ? linkElement.attr('href') : `https://www.gov.br${linkElement.attr('href')}`
                                };
                            } else {
                                return $(li).text().trim();
                            }
                        }).get();
                        tempContent.push(...items);
                    }
                } else if (currentSection === 'Situação Atual da investigação') {
                    if (element.is('p')) {
                        tempContent.push(element.text().trim());
                    }
                }
            }
        });
        
        // Ajouter le dernier contenu de section
        if (currentSection && tempContent.length > 0) {
            details[currentSection] = tempContent;
        }

        return details;

    } catch (error) {
        console.error(`❌ Erreur lors du scraping de la page de détail ${url}:`, error.message);
        return {};
    }
}

// Fonction de scraping principale et démarrage du serveur
async function runScraperAndServer() {
    console.log('Lancement du scraping...');
    const url = 'https://www.gov.br/mdic/pt-br/assuntos/comercio-exterior/defesa-comercial-e-interesse-publico/investigacoes/investigacoes-de-defesa-comercial';
    // Nom du fichier pour les données des engrais (phosphates)
    const filePath = path.join(publicPath, 'phosphates_data.json');
    const scrapedData = [];

    // Définir les mots-clés de recherche ('Índia',)
    const searchKeywords = ['Morocco', 'OCP', 'Mosaic', 'Nutrien', 'Yara', 'ICL', 'Maaden', 'Eurochem', 'Phosagro', 'CFIndustries', 'Jordan Phosphate'];

    try {
        const response = await axios.get(url);
        const $ = cheerio.load(response.data);

        const table = $('table.plain');
        const headers = [];
        table.find('tbody tr').first().find('td').each((i, el) => {
            headers.push($(el).text().trim());
        });

        const originIndex = headers.indexOf('ORIGEM');
        if (originIndex === -1) {
            console.error("Erreur: Colonne 'ORIGEM' non trouvée.");
            return;
        }

        const rows = table.find('tbody tr:not(:first-child)');
        for (const row of rows) {
            const rowData = {};
            const columns = $(row).find('td');
            const originCell = $(columns[originIndex]).text().trim();

            // Remplacer la condition de filtre par les nouveaux mots-clés
            // La condition est maintenant `true` si la cellule d'origine contient l'un des mots-clés
            const isMatch = searchKeywords.some(keyword => originCell.includes(keyword));

            if (isMatch) {
                columns.each((i, col) => {
                    const header = headers[i];
                    if (i === 0) {
                        const productText = $(col).text().trim();
                        rowData[header] = productText;
                        const productLink = $(col).find('a').attr('href');
                        if (productLink) {
                            const absoluteUrl = productLink.startsWith('http') ? productLink : `https://www.gov.br${productLink}`;
                            rowData['URL_PRODUIT'] = absoluteUrl;
                        }
                    } else {
                        const value = $(col).text().trim();
                        rowData[header] = value;
                    }
                });

                if (rowData['URL_PRODUIT']) {
                    console.log(`Scraping de la page de détail pour : ${rowData['PRODUTO']}`);
                    rowData['DETALHES'] = await scrapeDetailPage(rowData['URL_PRODUIT']);
                }

                scrapedData.push(rowData);
            }
        }

        await fs.mkdir(publicPath, { recursive: true });
        await fs.writeFile(filePath, JSON.stringify(scrapedData, null, 2), 'utf-8');
        console.log(`✅ Données sur les engrais (phosphates) sauvegardées avec succès dans ${filePath}.`);

    } catch (error) {
        console.error('❌ Erreur lors du scraping:', error.message);
    }
}

// Démarrer le serveur
app.use(express.static(publicPath));
app.get('/', (req, res) => {
    res.sendFile(path.join(publicPath, 'index.html'));
});

// Lancer le scraping au démarrage
runScraperAndServer();

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`Serveur démarré sur http://localhost:${PORT}`);
});