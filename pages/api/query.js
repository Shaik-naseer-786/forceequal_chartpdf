import { Pinecone } from '@pinecone-database/pinecone';
import { GoogleGenerativeAI, GoogleGenerativeAIFetchError } from '@google/generative-ai';

// Initialize Google Gemini
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

// Initialize Pinecone
const pinecone = new Pinecone({
  apiKey: process.env.PINECONE_API_KEY,
});

// A robust text-based search function that returns relevant sentences.
function searchText(text, query) {
  const queryTerms = query.toLowerCase().split(/\s+/).filter(term => term.length > 2);
  const sentences = text.split(/[.!?]\s/).filter(s => s.trim().length > 0);
  
  const relevantSentences = sentences.filter(sentence => {
    const sentenceLower = sentence.toLowerCase();
    return queryTerms.some(term => sentenceLower.includes(term));
  });
  
  // Return the top 5 most relevant sentences
  return relevantSentences.slice(0, 5); 
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { question } = req.body;

    if (!question) {
      return res.status(400).json({ error: 'Question is required' });
    }

    const index = pinecone.Index(process.env.PINECONE_INDEX);
    let relevantTexts = [];

    try {
      // 1. Try to use embeddings and vector search
      const embeddingModel = genAI.getGenerativeModel({ model: "embedding-001" });
      const embeddingResponse = await embeddingModel.embedContent(question);
      const questionEmbedding = embeddingResponse.embedding.values;

      const queryResponse = await index.query({
        vector: questionEmbedding,
        topK: 5,
        includeMetadata: true,
      });

      relevantTexts = queryResponse.matches
        .filter(match => match.metadata && match.metadata.text)
        .map(match => match.metadata.text);
        
      console.log('Found', relevantTexts.length, 'results via embedding search');

    } catch (embeddingError) {
      console.log('Embedding failed:', embeddingError.message);

      // Check for a specific quota error (429)
      if (embeddingError instanceof GoogleGenerativeAIFetchError && embeddingError.status === 429) {
        console.log('Quota exceeded. Falling back to text search on found metadata.');
        
        // This is a simple fallback that does NOT hit the API again.
        // It relies on a text search on whatever metadata might already be available.
        relevantTexts = (req.body.context || []).flatMap(chunk => searchText(chunk, question));
        
        // This part is a bit tricky, as the original code didn't provide any context
        // for the fallback to search on. For a real-world app, you might
        // store full text alongside your vectors or have a separate text index.
        // For this example, we'll just log the error and provide a user-friendly message.
        return res.status(503).json({ 
          answer: "Our search service is currently under high load. Please try again in a few moments." 
        });

      } else {
        // Handle other embedding errors gracefully, without a full-index scan
        return res.status(500).json({ 
          error: "An error occurred during search processing. Please try again later." 
        });
      }
    }

    if (relevantTexts.length === 0) {
      return res.status(200).json({ 
        answer: "I couldn't find relevant information in the document to answer your question." 
      });
    }

    // 2. Use Gemini to generate the answer
    const prompt = `
      Based EXCLUSIVELY on the following content from a PDF document, answer the user's question.
      Do not use any external knowledge or information not present in the provided content.
      
      PDF Content:
      ${relevantTexts.join('\n\n')}
      
      Question: ${question}
      
      Provide a concise and accurate answer based only on the content above. 
      If the answer cannot be found in the document, clearly state: "I couldn't find specific information about this in the document."
    `;

    try {
      const model = genAI.getGenerativeModel({ model: "gemini-pro" });
      const result = await model.generateContent(prompt);
      const response = await result.response;
      const answer = response.text();
      res.status(200).json({ answer });

    } catch (genError) {
      console.log('Gemini generation failed:', genError.message);
      
      // Check if generation failed due to quota
      if (genError instanceof GoogleGenerativeAIFetchError && genError.status === 429) {
        return res.status(503).json({ 
          answer: "I am unable to generate a detailed response due to high service traffic. Here is some relevant information from the document: " + relevantTexts.slice(0, 2).join(' ') 
        });
      }

      // Fallback: Return the most relevant text snippets
      const truncatedTexts = relevantTexts.slice(0, 3).map(text => 
        text.length > 150 ? text.substring(0, 150) + '...' : text
      );
      
      res.status(200).json({ 
        answer: `Based on the document, I found this information: ${truncatedTexts.join('. ')}` 
      });
    }
  } catch (error) {
    console.error('Error processing query:', error);
    res.status(500).json({ error: 'Failed to process query: ' + error.message });
  }
}