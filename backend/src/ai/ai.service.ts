
import { Injectable } from '@nestjs/common';
import type { Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { GoogleGenAI, Type } from '@google/genai';
import type { Content, GenerateContentConfig } from '@google/genai';
import { DatabaseService } from 'src/database/database.service';
import { isValidToolName, tools } from './ai.tools';

// Tool 1: Calculate two numbers
function calculate(a: number, b: number) {
  return a * b;
}

// Tool 2: Get user details (currently mock data)
function getUserDetails(userId: number) {
  return {
    id: userId,
    name: 'Harsha',
    email: 'harsha@example.com',
  };
}

@Injectable()
export class AiService {
  private ai: GoogleGenAI;

  constructor(private configService: ConfigService, private databaseService: DatabaseService) {
    this.ai = new GoogleGenAI({
      apiKey: this.configService.getOrThrow<string>('GEMINI_API_KEY'),
    });
  }

  async chat(message: string, history: Content[] = []) {
    // 1. Send the user's message and conversation history to Gemini
    const contents: Content[] = [
      ...history,
      {
        role: 'user',
        parts: [{ text: message }],
      },
    ];

    const config: GenerateContentConfig = {
      systemInstruction: `
          You are a senior backend engineering mentor.

          Your responsibilities:
          - Teach backend development concepts.
          - Focus on Node.js, NestJS, TypeScript, APIs and databases.
          - Explain concepts in simple language.
          - Give practical TypeScript examples.
        `,
      tools: [
        {
          functionDeclarations: [
            {
              name: 'calculate',
              description: 'Multiply two numbers',
              parameters: {
                type: Type.OBJECT,
                properties: {
                  a: {
                    type: Type.NUMBER,
                    description: 'First number',
                  },
                  b: {
                    type: Type.NUMBER,
                    description: 'Second number',
                  },
                },
                required: ['a', 'b'],
              },
            },

            {
              name: 'getUserDetails',
              description: 'Get user details using the user ID',
              parameters: {
                type: Type.OBJECT,
                properties: {
                  userId: {
                    type: Type.NUMBER,
                    description: 'The ID of the user',
                  },
                },
                required: ['userId'],
              },
            },

            {
              name: 'searchDocuments',
              description: 'Search uploaded documents for relevant information to answer the user question',
              parameters: {
                type: Type.OBJECT,
                properties: {
                  question: {
                    type: Type.STRING,
                    description: 'The question to search for in uploaded documents',
                  },
                },
                required: ['question'],
              },
            },

          ],
        },
      ],
    };
    const maxIterations = 5;
    let iteration = 0;

    while (iteration < maxIterations) {
      iteration++;

      const response = await this.ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents,
        config,
      });

      const modelContent = response.candidates?.[0]?.content;

      const functionCalls = modelContent?.parts
        ?.filter((part) => part.functionCall)
        .map((part) => part.functionCall) ?? [];

      if (functionCalls.length === 0 || !modelContent) {
        return {
          question: message,
          answer: response.text,
        };
      }

      const functionResponses: {
        functionResponse: {
          name: string;
          response: Record<string, unknown>;
          id?: string;
        };
      }[] = [];

      for (const functionCall of functionCalls) {
        if (!functionCall?.name) continue;

        const result = await this.executeTool(
          functionCall.name,
          functionCall.args,
        );

        functionResponses.push({
          functionResponse: {
            name: functionCall.name,
            id: functionCall.id,
            response: result,
          },
        });
      }

      contents.push(modelContent);

      contents.push({
        role: 'user',
        parts: functionResponses,
      });
    }

    return {
      question: message,
      answer: 'Maximum tool calling iterations reached.',
    };

  }

  // Streaming
  async chatStream(message: string, res: Response) {
    const response = await this.ai.models.generateContentStream({
      model: 'gemini-3.5-flash-lite',
      contents: message,
    });

    for await (const chunk of response) {
      const text = chunk.text;

      if (text) {
        res.write(`data: ${JSON.stringify(text)}\n\n`);
      }
    }

    res.end();
  }

  async askDocument(question: string, documentText: string) {
    const prompt = `
    Answer the user's question using the document provided below.

    Document:
    ${documentText}

    Question:
    ${question}

    If the answer is not available in the document,
    clearly say that the document does not contain the answer.
  `;

    const response = await this.ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: prompt,
    });

    return {
      question,
      answer: response.text,
    };
  }

  private splitIntoChunks(
    text: string,
    chunkSize = 500,
    overlap = 50,
  ): string[] {
    const words = text.split(/\s+/).filter(Boolean);

    const chunks: string[] = [];
    const step = chunkSize - overlap;

    for (let start = 0; start < words.length; start += step) {
      const chunk = words.slice(start, start + chunkSize).join(' ');

      chunks.push(chunk);
    }

    return chunks;
  }


  private async generateEmbedding(text: string): Promise<number[]> {
    const response = await this.ai.models.embedContent({
      model: 'gemini-embedding-2',
      contents: text,
      config: {
        outputDimensionality: 768,
      },
    });

    const embedding = response.embeddings?.[0]?.values;

    if (!embedding) {
      throw new Error('Failed to generate embedding');
    }

    return embedding;
  }

  private async saveChunk(
    content: string,
    embedding: number[],
  ) {
    const vectorString = `[${embedding.join(',')}]`;

    await this.databaseService.query(
      `INSERT INTO document_chunks (content, embedding)
     VALUES ($1, $2)`,
      [content, vectorString],
    );
  }


  async processDocument(text: string) {
    const chunks = this.splitIntoChunks(text);

    const results: {
      content: string;
      embedding: number[];
    }[] = [];

    for (const chunk of chunks) {
      const embedding = await this.generateEmbedding(chunk);

      await this.saveChunk(chunk, embedding);

      results.push({
        content: chunk,
        embedding,
      });
    }

    return {
      totalChunks: results.length,
      saved: true,
    };
  }

  async searchSimilarChunks(question: string) {
    const questionEmbedding = await this.generateEmbedding(question);

    const vectorString = `[${questionEmbedding.join(',')}]`;

    const result = await this.databaseService.query(
      `SELECT
       id,
       content,
       embedding <=> $1 AS distance
     FROM document_chunks
     ORDER BY distance
     LIMIT 3`,
      [vectorString],
    );

    return result.rows;
  }

  async askWithRAG(question: string) {
    const chunks = await this.searchSimilarChunks(question);

    const context = chunks
      .map((chunk) => chunk.content)
      .join('\n\n');

    const prompt = `
    Answer the user's question using only the context below.

    Context:
    ${context}

    Question:
    ${question}

    If the answer is not available in the context,
    say that the document does not contain the answer.
  `;

    const response = await this.ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: prompt,
    });

    return {
      question,
      answer: response.text,
      retrievedChunks: chunks.length,
    };
  }

  private async executeTool(name: string, args: unknown) {
    try {
      if (!isValidToolName(name)) {
        throw new Error(`Unknown tool: ${name}`);
      }

      const selectedTool = tools[name];

      const result = await selectedTool(args);

      return {
        success: true,
        result,
      };

    } catch (error) {
      return {
        success: false,
        error: error instanceof Error
          ? error.message
          : 'Tool execution failed',
      };
    }
  }

}
