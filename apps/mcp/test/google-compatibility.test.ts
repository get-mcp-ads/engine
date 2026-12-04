import {describe,it,expect} from 'vitest';
import {compactCatalogue,clientInstructions,TEXT_WORKFLOWS} from '../src/google-compatibility';
import {CAPABILITY_INSTRUCTIONS} from '../src/gateway';
describe('Google MCP profile',()=>{
 it('keeps the router/discovery within the 90 tool ceiling without mutating the full catalogue',()=>{
  const tools=[...Array.from({length:150},(_,i)=>({name:`tool_${i}`})),{name:'run_tool'},{name:'describe_tool'},{name:'list_accounts'}];
  const compact=compactCatalogue(tools);expect(compact).toHaveLength(90);expect(compact.slice(0,3)).toEqual(tools.slice(-3));expect(tools).toHaveLength(153);
 });
 it('does not claim embedded cards exist for text clients; UI clients keep their instructions',()=>{
  expect(clientInstructions(CAPABILITY_INSTRUCTIONS,true)).toBe(CAPABILITY_INSTRUCTIONS);
  const text=clientInstructions(CAPABILITY_INSTRUCTIONS,false);expect(text).not.toContain('to render the MCP App');expect(text).not.toContain('proposal/MCP App');expect(text).toContain(TEXT_WORKFLOWS);expect(text).toContain('Never claim every format');
 });
});
