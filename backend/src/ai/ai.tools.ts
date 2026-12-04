import { z } from 'zod';

const calculateSchema = z.object({
    a: z.number(),
    b: z.number(),
});

const getUserDetailsSchema = z.object({
    userId: z.number(),
});

function calculate(args: unknown) {
    const validatedArgs = calculateSchema.parse(args);

    return validatedArgs.a * validatedArgs.b;
}

function getUserDetails(args: unknown) {
    const validatedArgs = getUserDetailsSchema.parse(args);

    return {
        id: validatedArgs.userId,
        name: 'Harsha',
        email: 'harsha@example.com',
    };
}

export const tools = {
    calculate,
    getUserDetails
}

export function isValidToolName(
    name: string,
): name is keyof typeof tools {  //typeof tools gets the TypeScript type of this object.keyof gets the keys of that type.
    return Object.hasOwn(tools, name);
}