import { Pinecone } from '@pinecone-database/pinecone';
import { GoogleGenerativeAI } from '@google/generative-ai';
import pdfParse from 'pdf-parse';
import multer from 'multer';

// Initialize Google Gemini
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

// Initialize Pinecone
const pinecone = new Pinecone({
  apiKey: process.env.PINECONE_API_KEY,
});

// Configure multer for file upload
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024, // Reduce to 5MB limit
  },
});

// Simple cache for frequently used embeddings
const embeddingCache = new Map();

// Helper to run middleware
function runMiddleware(req, res, fn) {
  return new Promise((resolve, reject) => {
    fn(req, res, (result) => {
      if (result instanceof Error) {
        return reject(result);
      }
      return resolve(result);
    });
  });
}

// Function to ensure index exists with correct dimension
async function ensureIndex() {
  const indexName = process.env.PINECONE_INDEX;
  
  try {
    const indexes = await pinecone.listIndexes();
    
    // Check if index exists
    const existingIndex = indexes.indexes?.find(index => index.name === indexName);
    
    if (!existingIndex) {
      console.log(`Creating new index: ${indexName} with dimension 768`);
      await pinecone.createIndex({
        name: indexName,
        dimension: 768, // Match Gemini embedding-001 model dimension
        metric: 'cosine',
        spec: {
          serverless: {
            cloud: 'aws',
            region: 'us-east-1'
          }
        }
      });
      console.log('Index created. Waiting for initialization...');
      // Wait for index to be ready
      await new Promise(resolve => setTimeout(resolve, 30000));
      console.log('Index ready');
      return 768;
    } else {
      // Get index description to check current dimension
      const indexDescription = await pinecone.describeIndex(indexName);
      const currentDimension = indexDescription.dimension;
      console.log(`Index ${indexName} exists with dimension ${currentDimension}`);
      
      return currentDimension;
    }
  } catch (error) {
    console.error('Error ensuring index:', error);
    throw error;
  }
}

// Generate a simple non-zero vector for text storage
function generateSimpleVector(dimension, text) {
  // Create a vector with small non-zero values based on text content
  const vector = Array(dimension).fill(0.001); // Small non-zero values
  
  // Add some variation based on text content to ensure uniqueness
  const textHash = text.split('').reduce((acc, char) => acc + char.charCodeAt(0), 0);
  
  for (let i = 0; i < Math.min(10, dimension); i++) {
    vector[i] = 0.01 + (textHash % 100) / 10000;
  }
  
  return vector;
}

// Generate proper embedding using Gemini
async function generateEmbedding(text) {
  try {
    const embeddingModel = genAI.getGenerativeModel({ model: "embedding-001" });
    const embeddingResponse = await embeddingModel.embedContent(text);
    return embeddingResponse.embedding.values;
  } catch (error) {
    console.error('Error generating embedding:', error);
    // Fallback to simple vector if embedding fails
    return generateSimpleVector(768, text);
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    // Parse the form data using multer
    await runMiddleware(req, res, upload.single('pdf'));

    if (!req.file) {
      return res.status(400).json({ error: 'No PDF file uploaded' });
    }

    // Get index info first
    const indexName = process.env.PINECONE_INDEX;
    const indexDimension = await ensureIndex();

    // Extract text from PDF
    const pdfBuffer = req.file.buffer;
    const pdfData = await pdfParse(pdfBuffer);
    const pdfText = pdfData.text;

    if (!pdfText || pdfText.trim().length === 0) {
      return res.status(400).json({ error: 'No text could be extracted from the PDF' });
    }

    // Get the index reference
    const index = pinecone.Index(indexName);

    // For small PDFs, store the text directly
    if (pdfText.length < 5000) {
      // Generate a simple non-zero vector for storage
      const simpleVector = generateSimpleVector(indexDimension, pdfText);
      
      await index.upsert([{
        id: `full-text-${Date.now()}`,
        values: simpleVector, // Use non-zero vector
        metadata: { 
          text: pdfText, 
          isFullText: true,
          storedAt: new Date().toISOString()
        }
      }]);

      return res.status(200).json({ 
        success: true, 
        message: `PDF processed successfully. Text stored for direct search.`,
        isSmallPdf: true
      });
    }

    // For larger PDFs, use smaller chunks with proper embeddings
    const textChunks = splitTextIntoChunks(pdfText, 300);
    console.log(`Extracted ${textChunks.length} chunks from PDF`);
    
    let processedChunks = 0;
    const maxChunks = 10;

    for (let i = 0; i < Math.min(textChunks.length, maxChunks); i++) {
      const chunk = textChunks[i];
      const cacheKey = chunk.substring(0, 100);
      
      try {
        let embedding;
        
        // Check cache first
        if (embeddingCache.has(cacheKey)) {
          embedding = embeddingCache.get(cacheKey);
        } else {
          // Generate proper embedding with delay to avoid rate limits
          await new Promise(resolve => setTimeout(resolve, 1000));
          embedding = await generateEmbedding(chunk);
          
          // Cache the embedding
          embeddingCache.set(cacheKey, embedding);
        }
        
        // Store in Pinecone
        await index.upsert([{
          id: `chunk-${i}-${Date.now()}`,
          values: embedding,
          metadata: { 
            text: chunk,
            chunkIndex: i,
            totalChunks: Math.min(textChunks.length, maxChunks)
          }
        }]);
        
        processedChunks++;
        console.log(`Processed chunk ${i+1}/${Math.min(textChunks.length, maxChunks)}`);
      } catch (error) {
        console.error(`Error processing chunk ${i}:`, error.message);
        // Fall back to storing text with simple vector
        if (error.status === 429 || error.message.includes('rate')) {
          console.log('Rate limit hit, storing text with simple vector');
          const simpleVector = generateSimpleVector(indexDimension, chunk);
          
          await index.upsert([{
            id: `chunk-text-${i}-${Date.now()}`,
            values: simpleVector,
            metadata: { 
              text: chunk, 
              noEmbedding: true,
              error: 'rate_limit'
            }
          }]);
          processedChunks++;
        }
      }
    }

    res.status(200).json({ 
      success: true, 
      message: `PDF processed successfully. ${processedChunks} chunks stored.`,
      isSmallPdf: false,
      totalChunks: textChunks.length,
      processedChunks: processedChunks
    });
  } catch (error) {
    console.error('Error processing PDF:', error);
    res.status(500).json({ error: 'Failed to process PDF: ' + error.message });
  }
}

function splitTextIntoChunks(text, chunkSize = 300) {
  const chunks = [];
  const sentences = text.split(/(?<=[.!?])\s+/);
  let currentChunk = '';
  
  for (const sentence of sentences) {
    if ((currentChunk + sentence).length > chunkSize && currentChunk !== '') {
      chunks.push(currentChunk.trim());
      currentChunk = sentence;
    } else {
      currentChunk += ' ' + sentence;
    }
  }
  
  if (currentChunk.trim() !== '') {
    chunks.push(currentChunk.trim());
  }
  
  return chunks;
}

export const config = {
  api: {
    bodyParser: false,
  },
};